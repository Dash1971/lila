package lila.web

import play.api.libs.json.Json

import lila.core.config.{ BaseUrl, NetConfig, NetDomain, RateLimit }
import lila.core.email.EmailAddress

class NoSweatStructuredDataTest extends munit.FunSuite:
  test("upstream untrusted JSON serializer preserves values without executable markup"):
    val attack = "</script><script id=structured-data-probe>alert(1)</script>"
    val original = Json.obj("description" -> attack, attack -> Json.arr(attack, "quotes \" & < >"))
    val encoded = lila.common.String.html.safeJsonValue(original).value
    assert(!encoded.contains("<"), encoded)
    assertEquals(Json.parse(encoded), original)

  test("ordinary organization metadata retains its wrapper and content"):
    val net = NetConfig(
      domain = NetDomain("mutechess.org"),
      prodDomain = NetDomain("mutechess.org"),
      baseUrl = BaseUrl("https://mutechess.org"),
      stageBanner = false,
      siteName = "Mute Chess",
      crawlable = true,
      rateLimit = RateLimit(false),
      email = EmailAddress("unused@example.org"),
      logRequests = false
    )
    val html = NoSweatStaticContent.organizationScript(net).get.render
    assert(html.startsWith("<script type=\"application/ld+json\">"), html)
    assert(html.endsWith("</script>"), html)
    assert(html.contains("Mute Chess"), html)
    assert(html.contains("https://mutechess.org"), html)
    val json = Json.parse(html.substring(html.indexOf('>') + 1, html.lastIndexOf("</script>")))
    assertEquals((json \ "name").as[String], "Mute Chess")
    assertEquals((json \ "url").as[String], "https://mutechess.org")
