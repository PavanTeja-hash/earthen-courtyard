/* Teams: a fixed photo beside the list that crossfades to the hovered (or tapped) row. */
(function () {
  var fig = document.querySelector(".teams__photo"); if (!fig) return;
  var imgs = fig.querySelectorAll(".teams__frame img"), cap = fig.querySelector("figcaption");
  var front = 0, cur = "dayLawn";
  function show(li) {
    var key = li.getAttribute("data-peek"); if (!key || key === cur) return; cur = key;
    var next = imgs[1 - front];
    next.onload = function () { next.classList.add("is-on"); imgs[front].classList.remove("is-on"); front = 1 - front; };
    next.alt = li.querySelector("h3").textContent;
    next.src = window.ecPick ? window.ecPick(key, 900) : "";
    cap.textContent = li.getAttribute("data-peek-cap") || "";
    document.querySelectorAll(".teams__list li").forEach(function (x) { x.classList.toggle("is-on", x === li); });
  }
  imgs[0].classList.add("is-on");
  document.querySelectorAll(".teams__list li[data-peek]").forEach(function (li, i) {
    if (i === 0) li.classList.add("is-on");
    li.addEventListener("mouseenter", function () { show(li); });
    li.addEventListener("click", function () { show(li); });
  });
})();
