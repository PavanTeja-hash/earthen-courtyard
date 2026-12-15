/* Earthen Courtyard photo map.
   Source: the venue's own uploads on its Google Maps listing (owner profile 107021670274536108691).
   Kept only HD originals (at least 2852 px wide at full size), sharp, venue-only, no watermark or text overlay.
   Downloaded once (get-photos.ps1), colour graded and self-hosted in img/photos.
   If a photo fails, a local tonal fallback is used. Replace `src` with a local file any time. */
(function () {
  var G = "https://lh3.googleusercontent.com/";
  /* Photos are self-hosted in img/photos (graded to one calm, earthy look): NAME.webp ~2000px, NAME-sm.webp ~1000px. */
  var KEY = "";
  function g(path, w, h, alt, mood, fb) {
    var name = KEY;
    return {
      base: G + path, w: w, h: h, alt: alt, mood: mood,
      fallback: "img/fallback-" + fb + ".jpg",
      url: function (px) { return "img/photos/" + name + (px > 1200 ? "" : "-sm") + ".webp"; },
    };
  }
  var P = {
    dayPath:     (KEY = "dayPath", g)("grass-cs/AABkmLcXfheLADyUGSiPw7NSvh_GH8ZogJ3WwIQBouJ8xJSK2E-I-5RUoh5qjk_ZwQ__4sHdBjmTutQQVERheDbhIv0D7RVLwHwhfe_83-MH6aksrTSHhafUolXHgc9aGY4jYOQqmRs", 4032, 3024, "The stone path across the lawn on a bright afternoon, lined with lamp bollards and terracotta water bowls", "day", "day"),
    dayLawn:     (KEY = "dayLawn", g)("gps-cs-s/ANWiy9R5G4ZbbmHQ_Vd1WMC5wQpSEzvSvGzJktheLx1cihDygIT0zqz72Gw3PjowcSC2tRGGGQO-wGM--b8HxnbfAfwtPfwFl4LgQSDspRHcxI7uZinrf6EuftBW2FECLhrd_-ly78RSNA", 3024, 4032, "Tree-shaded lawn with a lily bowl, white kerbs and the cottage beyond", "day", "day"),
    nightGarden: (KEY = "nightGarden", g)("grass-cs/AABkmLdu9wxLmeeyJ5lydtU5cQAkpdV_IZvLrC8__w0ejRvhGfDMSZJFiPuHgKgwvgZE_7nEmwPAJSUjnQal4uxTQQio5uMz9nMVjOfHymp-3Yt9_uk8slBt_PGyOSBS8_eWXDf-Sc7hFw", 5712, 4284, "The garden at night with yellow timber walls, bollards and strands of light", "night", "night"),
    nightCottage:(KEY = "nightCottage", g)("grass-cs/AABkmLen668daNq1PXEZx9nxVaiMj-2_3vL20vxFAr0qXbQVxO9IGgnX1TPog7WACkl1CpBituwTOqAOMlxHrhjBsP9KmemwfRe0dbyw_Pw5hHc5CRhigqFtY8bYGazkvsjr0XIiwkY", 5504, 4128, "The cottage verandah and white picket fence lit up at night across the lawn", "night", "night"),
    nightPath:   (KEY = "nightPath", g)("grass-cs/AABkmLd9I7YbS4rCtSd7_ifcj45n5VuQ52jrUTBcf3nxUK_TPa3LtHLUwGbLouPXhajYoh-HIN2ogi13_IqZf77Od0UBwx_WVoYGlzprtRjeuHagJFVgeHeWawGmakA6VIhfSrEdN8al", 3971, 5294, "The stone path at night between glowing bollards, leading to the yellow gate", "night", "night"),
    lightTree:   (KEY = "lightTree", g)("grass-cs/AABkmLfAUcC2re1qDhA8NBv-rDqWXwlggpGFtnaetKCCighsdODZmyaeBnFPcQEd0kH66w-7AryOGE9OBH3dNFUljGvtQSbZYkdQOPdJCz4Qseoueg4C2dqBKJu6IODm15n_vDPdAPEE", 3024, 4032, "A tree hung with falling strands of fairy lights over the lawn", "night", "night"),
    palmCottage: (KEY = "palmCottage", g)("grass-cs/AABkmLeOFKDCoRF91Qfx7-QPlCXCPeow3Qar2Tz6Qceu58yAhQya-8CuBlalNtsieqLHXNltOLi2CAixZ4WCIDUcFJKMOHY5m5ytgQcLFizfD6cQJijWh9wtZO-H4m3jjNuDpwURtRo", 2852, 3803, "The cottage at night framed by a palm wrapped in lights", "night", "night"),
  };

  function pick(key, px) {
    var d = P[key]; if (!d) return "img/fallback-day.jpg";
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var want = Math.round((px || window.innerWidth) * dpr);
    return d.url(want > 1400 ? 2400 : 1200);
  }

  /* Set an <img> with fallback. */
  function setImage(img, key, opts) {
    var d = P[key]; opts = opts || {};
    img.referrerPolicy = "no-referrer";
    img.decoding = "async";
    img.loading = opts.eager ? "eager" : "lazy";
    if (opts.eager) img.fetchPriority = "high";
    if (!d) { img.src = "img/fallback-day.jpg"; return img; }
    if (!img.alt) img.alt = d.alt;
    img.width = d.w; img.height = d.h;
    var tried = 0;
    img.onerror = function () { tried++; if (tried === 1) img.src = d.url(1200); else { img.onerror = null; img.src = d.fallback; } };
    img.src = pick(key, opts.px || img.dataset.px || img.getBoundingClientRect().width || window.innerWidth);
    return img;
  }
  function hydrate(root) {
    (root || document).querySelectorAll("img[data-img]").forEach(function (img) {
      if (img.dataset.h) return; img.dataset.h = "1";
      setImage(img, img.dataset.img, { eager: img.hasAttribute("data-eager"), px: +img.dataset.px || 0 });
    });
  }
  window.EC_PHOTOS = P;
  window.ecPick = pick;
  window.ecSetImage = setImage;
  window.ecHydrate = hydrate;
})();
