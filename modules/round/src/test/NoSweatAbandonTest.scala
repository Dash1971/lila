package lila.round

import chess.{ ByColor, Centis, Clock, Color, Rated, Status }
import chess.format.pgn.PgnStr
import scala.concurrent.{ Future, Promise }

import lila.core.game.{ Game, GameRule, Player, Pov, Source }
import lila.core.socket.SocketVersion
import lila.tree.ParseImport

class NoSweatAbandonTest extends munit.FunSuite:
  private given Executor = scala.concurrent.ExecutionContext.global
  private val bot = UserId("managed-maia")
  private val human = UserId("human")

  private def game(
      anonymous: Boolean = true,
      moves: String = "1. e4 e5 *",
      botColor: Color = Color.Black
  ): Game =
    val chessGame = ParseImport
      .full(PgnStr(moves))
      .toOption
      .get
      .game
      .copy(clock = Some(Clock.Config(Clock.LimitSeconds(300), Clock.IncrementSeconds(3)).toClock.start))
    lila.core.game
      .newGame(
        chess = chessGame,
        players = ByColor(color =>
          Player(
            id = GamePlayerId(if color.white then "aaaa" else "bbbb"),
            color = color,
            aiLevel = None,
            userId = if color == botColor then Some(bot) else Option.unless(anonymous)(human)
          )
        ),
        rated = Rated(!anonymous),
        source = Source.Pool,
        pgnImport = None
      )
      .withId(GameId("abcdefgh"))
      .start

  private def status(
      humanGone: Boolean,
      botOnline: Boolean = true,
      botColor: Color = Color.Black
  ): SocketStatus =
    val online = ByColor(color => color == botColor && botOnline)
    val gone = ByColor(color => color != botColor && humanGone)
    SocketStatus(SocketVersion(0), online.white, gone.white, online.black, gone.black)

  private def run(g: Game, socket: SocketStatus, managed: Option[UserId] = Some(bot)) =
    var claims = List.empty[Pov]
    var reads = 0
    NoSweatAbandon(
      g,
      managed,
      true,
      _ =>
        reads += 1; Future.successful(socket)
      ,
      pov => claims = pov :: claims,
      _ => fail("unexpected clock flag")
    ).map(_ => (claims, reads))

  test("anonymous and registered humans are claimed only after native long-gone eligibility"):
    Future.traverse(List(true, false)): anonymous =>
      run(game(anonymous), status(true)).map: (claims, reads) =>
        assertEquals(claims.map(_.color), List(Color.Black))
        assertEquals(claims.flatMap(_.player.userId), List(bot))
        assertEquals(reads, 1)

  test("Black human abandonment is claimed by the White Maia seat"):
    val g = game(moves = "1. e4 e5 2. Nf3 *", botColor = Color.White)
    run(g, status(true, botColor = Color.White)).map: (claims, _) =>
      assertEquals(claims.map(_.color), List(Color.White))

  test("a connected or briefly disconnected human is never claimed"):
    run(game(), status(false)).map(result => assertEquals(result._1, Nil))

  test("an offline Maia cannot claim a disconnected human"):
    run(game(), status(true, botOnline = false)).map(result => assertEquals(result._1, Nil))

  test("background, friend and unhealthy-adapter polls provide no managed claimant"):
    run(game(), status(true), None).map: (claims, reads) =>
      assertEquals(claims, Nil)
      assertEquals(reads, 0)

  test("the claimed bot must actually own the opponent seat"):
    run(game(), status(true), Some(UserId("other-bot"))).map: (claims, reads) =>
      assertEquals(claims, Nil)
      assertEquals(reads, 0)

  test("first-move games, finished games, no-clock games and no-claim rules are ineligible"):
    val g = game()
    val noClaim = g.copy(metadata = g.metadata.copy(rules = Set(GameRule.noClaimWin)))
    val noClock = g.copy(chess = g.chess.copy(clock = None))
    Future.traverse(List(game(moves = "*"), g.copy(status = Status.Resign), noClock, noClaim)): candidate =>
      run(candidate, status(true)).map: (claims, reads) =>
        assertEquals(claims, Nil)
        assertEquals(reads, 0)

  test("no claim is sent on Maia's turn even if the human has disconnected"):
    run(game(moves = "1. e4 e5 2. Nf3 *"), status(true)).map: (claims, reads) =>
      assertEquals(claims, Nil)
      assertEquals(reads, 0)

  test("a reconnect observed while reading native status prevents the claim"):
    val snapshot = Promise[SocketStatus]()
    var claims = 0
    val pending =
      NoSweatAbandon(game(), Some(bot), true, _ => snapshot.future, _ => claims += 1, _ => fail("flag"))
    snapshot.success(status(false))
    pending.map(_ => assertEquals(claims, 0))

  test("status lookup errors do not fabricate a result"):
    var claims = 0
    val pending = NoSweatAbandon(
      game(),
      Some(bot),
      true,
      _ => Future.failed(new RuntimeException("socket unavailable")),
      _ => claims += 1,
      _ => fail("flag")
    )
    pending.failed.map: error =>
      assertEquals(error.getMessage, "socket unavailable")
      assertEquals(claims, 0)

  test("expired human and background games request native flag checks without a disconnect claim"):
    val g = game()
    val expired = g.copy(chess = g.chess.copy(clock = g.clock.map(_.giveTime(Color.White, Centis(-360000)))))
    assert(expired.outoftime(withGrace = true))
    Future.traverse(List(Some(bot), None)): claimant =>
      var flags = List.empty[GameId]
      NoSweatAbandon(
        expired,
        claimant,
        true,
        _ => fail("expired clocks do not need socket status"),
        _ => fail("native flag takes precedence over disconnect claims"),
        game => flags = game.id :: flags
      ).map(_ => assertEquals(flags, List(expired.id)))

  test("an unhealthy poll neither flags expired clocks nor claims disconnected humans"):
    val g = game()
    val expired = g.copy(chess = g.chess.copy(clock = g.clock.map(_.giveTime(Color.White, Centis(-360000)))))
    Future.traverse(List(g, expired)): candidate =>
      NoSweatAbandon(
        candidate,
        Some(bot),
        false,
        _ => fail("unhealthy poll must not read status"),
        _ => fail("unhealthy poll must not claim"),
        _ => fail("unhealthy poll must not flag")
      )

  test("Maia can answer only the same pending human offer on a live clock"):
    for color <- List(Color.White, Color.Black) do
      val moves = color.fold("1. e4 e5 2. Nf3 *", "1. e4 e5 *")
      val g = game(moves = moves, botColor = color)
      val offered = g.updatePlayer(!color, _.copy(isOfferingDraw = true))
      val pov = offered.pov(color)
      val reply =
        RoundAsyncActor.MaiaDrawReply(pov.playerId, g.ply.value, chess.format.Fen.write(g.chess).value, true)
      assert(reply.current(pov))
      assert(!reply.current(g.pov(color)))
      assert(!reply.current(offered.pov(!color)))
      assert(!reply.copy(ply = 99).current(pov))
      assert(!reply.copy(fen = "old").current(pov))
      val expired =
        offered.copy(chess = offered.chess.copy(clock = g.clock.map(_.giveTime(!color, Centis(-360000)))))
      assert(!reply.current(expired.pov(color)))

  test("a draw offered during Maia's turn can only be declined"):
    val g = game(moves = "1. e4 e5 2. Nf3 *").updatePlayer(Color.White, _.copy(isOfferingDraw = true))
    val pov = g.pov(Color.Black)
    val reply =
      RoundAsyncActor.MaiaDrawReply(pov.playerId, g.ply.value, chess.format.Fen.write(g.chess).value, false)
    assert(reply.current(pov))
    assert(!reply.copy(accept = true).current(pov))

  test("Maia resignation is bound to a live seat and exact current position after the opening"):
    val line =
      "1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 Nb8 10. d4 Nbd7"
    for color <- List(Color.White, Color.Black) do
      val g = game(moves = line + color.fold(" *", " 11. c4 *"), botColor = color)
      val pov = g.pov(color)
      val request =
        RoundAsyncActor.MaiaResign(pov.playerId, g.ply.value, chess.format.Fen.write(g.chess).value)
      assert(request.current(pov))
      assert(!request.current(g.pov(!color)))
      assert(!request.copy(playerId = g.pov(!color).playerId).current(g.pov(!color)))
      assert(!request.copy(ply = 99).current(pov))
      assert(!request.copy(fen = "old").current(pov))
      val expired = g.copy(chess = g.chess.copy(clock = g.clock.map(_.giveTime(color, Centis(-360000)))))
      assert(!request.current(expired.pov(color)))
    val early = game(botColor = Color.White)
    val opening = RoundAsyncActor.MaiaResign(
      early.pov(Color.White).playerId,
      early.ply.value,
      chess.format.Fen.write(early.chess).value
    )
    assert(!opening.current(early.pov(Color.White)))
