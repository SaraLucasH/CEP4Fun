// Vista del profesor. Textos en la seccion "gamification" de public/i18n/*.json. Todo el contenido se escribe con textContent: son datos introducidos por usuarios.
(function () {
    var lang = (localStorage.getItem("lang") || "en").slice(0, 2) === "es" ? "es" : "en";
    var t, texts;
    var openUser = null;
    var byId = function (id) { return document.getElementById(id); };

    function applyTexts(dictionary) {
        texts = dictionary.gamification;
        t = texts.teacher;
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

    function node(tag, className, text) {
        var element = document.createElement(tag);
        if (className) element.className = className;
        if (text !== undefined) element.textContent = text;
        return element;
    }

    function date(value) {
        return value ? new Date(value).toLocaleString(lang) : "—";
    }

    // Ficha de un alumno: sus insignias, conseguidas o no, y sus avisos por evento
    function studentDetail(student, allBadges) {
        var box = node("div", "detail");
        box.appendChild(node("h3", null, texts.badges + " (" + student.badges.length + "/" + allBadges.length + ")"));
        var list = node("ul", "badges");
        allBadges.forEach(function (badge) {
            var earned = student.badges.indexOf(badge.id) >= 0;
            var item = node("li", earned ? "earned" : "");
            item.appendChild(node("b", null, (earned ? "✔ " : "○ ") + texts.badge[badge.id].name));
            item.appendChild(node("span", null, texts.groups[badge.group] + " · " + texts.badge[badge.id].description));
            item.appendChild(node("span", null, earned ? date(student.badgeDates[badge.id]) : t.notEarned));
            list.appendChild(item);
        });
        box.appendChild(list);
        box.appendChild(node("h3", null, t.studentEvents));
        var table = node("table");
        fill(table, t.studentColumns, student.events.map(function (event) {
            return [event.topic, event.failed, event.fixed, event.open];
        }), t.noEvents);
        box.appendChild(table);
        return box;
    }

    function render(data) {
        var admin = data.role === "ADMIN";
        // La columna del profesor solo tiene sentido para quien ve a varios
        var visible = function (value, index) { return admin || index !== 1; };

        var drawStudents = function () {
            var query = byId("search").value.trim().toLowerCase();
            var shown = data.students.filter(function (s) {
                return (s.user + " " + s.name + " " + s.email).toLowerCase().indexOf(query) >= 0;
            });
            var table = byId("students");
            fill(table, t.columns.filter(visible), shown.map(function (s) {
                return [
                    [s.user, s.name], s.teacher || "—", s.points, texts.levels[s.level] || s.level,
                    s.badges.length + "/" + data.allBadges.length, s.fixes, s.compiles, date(s.lastActivity)
                ].filter(visible);
            }), t.noStudents);

            // De abajo arriba: insertar la ficha no desplaza las filas que quedan por preparar
            for (var i = shown.length - 1; i >= 0; i--) {
                var student = shown[i];
                var row = table.rows[i + 1];
                var toggle = node("button", "student", student.user);
                toggle.type = "button";
                toggle.setAttribute("aria-expanded", String(openUser === student.user));
                row.cells[0].firstChild.replaceWith(toggle);
                row.className = "clickable";
                row.addEventListener("click", (function (user) {
                    return function () {
                        openUser = openUser === user ? null : user;
                        drawStudents();
                    };
                })(student.user));
                if (openUser === student.user) {
                    var cell = table.insertRow(i + 2).insertCell();
                    cell.colSpan = row.cells.length;
                    cell.appendChild(studentDetail(student, data.allBadges));
                }
            }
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
