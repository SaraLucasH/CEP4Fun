// Vista del profesor. Textos en la seccion "gamification" de public/i18n/*.json. Todo el contenido se escribe con textContent: son datos introducidos por usuarios.
(function () {
    var lang = (localStorage.getItem("lang") || "en").slice(0, 2) === "es" ? "es" : "en";
    var t, levels;
    var byId = function (id) { return document.getElementById(id); };

    function applyTexts(dictionary) {
        t = dictionary.gamification.teacher;
        levels = dictionary.gamification.levels;
        document.documentElement.lang = lang;
        document.title = "CEP4Fun - " + t.title;
        document.querySelectorAll("[data-text]").forEach(function (node) { node.textContent = t[node.dataset.text]; });
        byId("search").placeholder = t.search;
    }

    function cell(row, tag, text, detail) {
        var node = document.createElement(tag);
        node.textContent = text;
        if (detail) {
            var small = document.createElement("small");
            small.textContent = detail;
            node.appendChild(small);
        }
        row.appendChild(node);
    }

    function fill(table, headers, rows, empty) {
        table.replaceChildren();
        var head = table.insertRow();
        headers.forEach(function (header) { cell(head, "th", header); });
        rows.forEach(function (values) {
            var row = table.insertRow();
            values.forEach(function (value) {
                if (Array.isArray(value)) cell(row, "td", value[0], value[1]);
                else cell(row, "td", value);
            });
        });
        if (!rows.length) {
            var only = table.insertRow().insertCell();
            only.colSpan = headers.length;
            only.textContent = empty;
        }
    }

    function render(data) {
        var admin = data.role === "ADMIN";
        // La columna del profesor solo tiene sentido para quien ve a varios
        var visible = function (value, index) { return admin || index !== 1; };

        var drawStudents = function () {
            var query = byId("search").value.trim().toLowerCase();
            var rows = data.students.filter(function (s) {
                return (s.user + " " + s.name + " " + s.email).toLowerCase().indexOf(query) >= 0;
            }).map(function (s) {
                return [
                    [s.user, s.name], s.teacher || "—", s.points, levels[s.level] || s.level,
                    s.badges.length + "/" + data.allBadges, s.fixes, s.compiles,
                    s.lastActivity ? new Date(s.lastActivity).toLocaleString(lang) : "—"
                ].filter(visible);
            });
            fill(byId("students"), t.columns.filter(visible), rows, t.noStudents);
        };
        byId("search").addEventListener("input", drawStudents);
        drawStudents();

        fill(byId("topics"), t.topicColumns, data.topics.map(function (topic) {
            return [topic.topic, topic.failed, topic.fixed, Math.round(100 * topic.fixed / topic.failed) + "%", topic.students];
        }), t.noEvents);

        byId("summary").textContent = t.summary
            .replace("{students}", data.students.length)
            .replace("{active}", data.students.filter(function (s) { return s.lastActivity; }).length);
        byId("message").hidden = true;
        byId("report").hidden = false;
        byId("export").hidden = false;
    }

    fetch("/i18n/" + lang + ".json")
        .then(function (response) { return response.json(); })
        .then(function (dictionary) {
            applyTexts(dictionary);
            return fetch("/gamification/teacher/report")
                .then(function (response) {
                    if (!response.ok) throw response.status;
                    return response.json();
                })
                .then(render)
                .catch(function (status) {
                    byId("message").textContent = status === 401 ? t.login : status === 403 ? t.forbidden : t.error;
                });
        });
})();
