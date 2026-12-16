(function () {
  var KEY = "op-admin";
  var form = document.getElementById("login");
  var input = document.getElementById("password");
  var status = document.getElementById("status");
  var report = document.getElementById("report");

  function row(body, cells) {
    var tr = body.insertRow();
    cells.forEach(function (value) { tr.insertCell().textContent = value; });
  }

  function total(label, value) {
    var box = document.createElement("div");
    var dt = document.createElement("dt");
    var dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    box.append(dt, dd);
    document.getElementById("totals").append(box);
  }

  function show(data) {
    var today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
    var visitors = 0, views = 0, now = 0;
    ["totals", "pages", "days"].forEach(function (id) { document.getElementById(id).textContent = ""; });

    data.days.slice().reverse().forEach(function (d) {
      visitors += d.visitors;
      views += d.views;
      if (d.day === today) now = d.visitors;
      row(document.getElementById("days"), [d.day, d.visitors, d.views]);
    });
    Object.keys(data.pages)
      .sort(function (a, b) { return data.pages[b] - data.pages[a]; })
      .forEach(function (page) { row(document.getElementById("pages"), [page, data.pages[page]]); });

    total("Visitors today", now);
    total("Visitors in total", visitors);
    total("Page views in total", views);
    status.textContent = data.days.length ? "" : "No visits recorded yet.";
    form.hidden = true;
    report.hidden = false;
  }

  function load(password) {
    status.textContent = "Loading.";
    fetch("/api/stats", { headers: { Authorization: "Bearer " + encodeURIComponent(password) } })
      .then(function (res) {
        return res.json().then(function (data) {
          if (!res.ok) throw new Error(data.error);
          sessionStorage.setItem(KEY, password);
          localStorage.setItem("op-no-count", "1");
          show(data);
        });
      })
      .catch(function (err) {
        sessionStorage.removeItem(KEY);
        status.textContent = err.message || "Could not load the figures.";
      });
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    load(input.value);
  });
  document.getElementById("signout").addEventListener("click", function () {
    sessionStorage.removeItem(KEY);
    location.reload();
  });
  if (sessionStorage.getItem(KEY)) load(sessionStorage.getItem(KEY));
})();
