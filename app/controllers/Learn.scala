package controllers

import play.api.libs.json.*

import lila.app.*

final class Learn(env: Env) extends LilaController(env):

  import lila.learn.LearnHandlers.given

  def index = OpenOrScoped(_.Web.Mobile)(serveIndex)
  def indexLang = LangPage(routes.Learn.index)(serveIndex)

  private def serveIndex(using ctx: Context) = NoBot:
    pageHit
    val endgames = get("endgames").contains("1")
    if env.noSweat.enabled && (endgames || get("openings").contains("1")) then
      val pref = ctx.pref
      val board = Json.obj(
        "animationDuration" -> pref.animationMillis,
        "autoQueen" -> pref.autoQueen,
        "coords" -> pref.coords,
        "destination" -> pref.destination,
        "enablePremove" -> pref.premove,
        "highlight" -> pref.highlight,
        "is3d" -> pref.is3d,
        "moveEvent" -> pref.moveEvent,
        "resizeHandle" -> pref.resizeHandle,
        "rookCastle" -> (pref.rookCastle == lila.pref.Pref.RookCastle.YES)
      )
      Ok.page(views.learn.trainer(board, endgames)).map(_.enforceCrossSiteIsolation)
    else
      ctx.me
        .traverse: me =>
          env.learn.api.get(me).map(Json.toJson)
        .flatMap: progress =>
          negotiate(Ok.page(views.learn(progress)), JsonOk(progress))

  def score = AuthOrScopedBody(_.Web.Mobile) { ctx ?=> me ?=>
    bindForm(lila.learn.StageProgress.form)(
      jsonFormError,
      (stage, level, s) =>
        val score = lila.learn.StageProgress.Score(s)
        for
          _ <- env.learn.api.setScore(me, stage, level, score)
          _ <- env.activity.write.learn(me, stage)
        yield jsonOkResult
    )
  }

  def reset = AuthOrScopedBody(_.Web.Mobile) { _ ?=> me ?=>
    for _ <- env.learn.api.reset(me)
    yield jsonOkResult
  }
