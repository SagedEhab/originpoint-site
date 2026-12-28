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
    var inbox = document.getElementById("enquiries");
    inbox.textContent = "";
    (data.enquiries || []).forEach(function (item) {
      var article = document.createElement("article");
      var heading = document.createElement("h3");
      heading.textContent = item.name;
      var details = document.createElement("p");
      details.textContent = item.created_at + " / " + item.stage;
      var email = document.createElement("a");
      email.href = "mailto:" + encodeURIComponent(item.email);
      email.textContent = item.email;
      var message = document.createElement("p");
      message.className = "admin__message";
      message.textContent = item.message;
      article.append(heading, details, email, message);
      if (item.notifications) {
        var delivery = document.createElement("p");
        delivery.textContent = "Email notifications accepted for delivery: " + item.notifications.accepted + " of " + item.notifications.total + ".";
        if (item.notifications.accepted < item.notifications.total) delivery.textContent += " Pending notifications retry automatically.";
        article.append(delivery);
      }
      inbox.append(article);
    });
    if (!(data.enquiries || []).length) inbox.textContent = "No enquiries yet.";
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
  document.getElementById("import-file").addEventListener("change", async function (event) {
    var file = event.target.files[0];
    if (!file) return;
    var feedback = document.getElementById("import-status");
    feedback.textContent = "Restoring earlier totals.";
    try {
      if (file.size > 100000) throw new Error("The statistics export is too large.");
      var response = await fetch("/api/import", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + encodeURIComponent(sessionStorage.getItem(KEY) || "") },
        body: await file.text()
      });
      var result = await response.json();
      if (!response.ok) throw new Error(result.error);
      feedback.textContent = "Earlier totals restored.";
      load(sessionStorage.getItem(KEY));
    } catch (error) { feedback.textContent = error.message || "Could not restore the totals."; }
  });
  if (sessionStorage.getItem(KEY)) load(sessionStorage.getItem(KEY));
})();
