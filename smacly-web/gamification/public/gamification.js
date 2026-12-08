// Interfaz de gamificacion. Autocontenida: carga sus estilos, crea sus elementos junto al marcador
// y usa del editor solo idSession, socket, toastr, buildHttpPost, translate y #points.
// Los textos estan en la seccion "gamification" de public/i18n/*.json.
(function () {
    var ICONS = { first_fix: "fa-wrench", fix_10: "fa-screwdriver-wrench", first_compile: "fa-file-circle-check", compile_5: "fa-cubes",
        workspace_fix_5: "fa-broom", first_try_3: "fa-bullseye", security_trio: "fa-bug-slash", clean_contract: "fa-shield-halved" };

    var profile = null;
    var boundSession = null;
    var isTeacher = false;
    var button, panel;

    function text(key, params) {
        return translate("gamification." + key, params);
    }

    // Workspace guardado que esta abierto, si lo hay (SmaCly solo le pone nombre al cargarlo o guardarlo)
    function currentWorkspace() {
        if (typeof nombreWorkspaceActual === "undefined" || !nombreWorkspaceActual) return null;
        return localStorage.getItem("workspaceIdActual");
    }

    function post(path, body) {
        return fetch("/gamification/" + path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
    }

    // Asocia el idSession actual (cambia al limpiar el workspace) con el usuario y el workspace
    function bindSession() {
        if (typeof idSession === "undefined") return;
        var workspaceId = currentWorkspace();
        var key = idSession + "|" + workspaceId;
        if (key === boundSession) return;
        boundSession = key;
        post("session", { idSession: idSession, workspace: workspaceId }).then(function (response) {
            if (!response.ok) boundSession = null;
        }).catch(function () { boundSession = null; });
    }

    // Antes de compilar se indica que bloques forman el contrato
    function wrapCompile(name) {
        var compile = window[name];
        if (typeof compile !== "function") return;
        window[name] = function () {
            var self = this, args = arguments;
            var blockIds = workspace.getAllBlocks(false).map(function (block) { return block.id; });
            return post("compile-context", { blockIds: blockIds })
                .catch(function () {})
                .then(function () { return compile.apply(self, args); });
        };
    }

    function element(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function render() {
        // Sin las plantillas cargadas aun: se pintara al aplicarse el idioma
        if (!profile || !window.I18N) return;
        var level = text("levels." + profile.level.id);
        document.getElementById("points").textContent = profile.points;
        button.textContent = level;

        panel.replaceChildren();
        if (isTeacher) {
            var link = element("a", null, text("teacher.title"));
            link.href = "/gamification/teacher.html";
            link.target = "_blank";
            panel.appendChild(link);
        }
        panel.appendChild(element("strong", null, text("level") + ": " + level));
        panel.appendChild(element("div", null, profile.points + " " + text("points")));

        var next = profile.level.next;
        if (next) {
            var bar = element("progress");
            bar.max = next.minPoints - profile.level.minPoints;
            bar.value = Math.max(0, profile.points - profile.level.minPoints);
            panel.appendChild(bar);
            panel.appendChild(element("small", null, Math.max(0, next.minPoints - profile.points) + " " + text("points") + " "
                + text("next", { name: text("levels." + next.id) })));
        } else {
            panel.appendChild(element("small", null, text("maxLevel")));
        }

        panel.appendChild(element("div", "gm-stats", text("fixes") + ": " + profile.stats.fixes + " · " + text("compiles") + ": " + profile.stats.compiles));
        panel.appendChild(element("strong", null, text("badges") + " (" + profile.badges.length + "/" + profile.allBadges.length + ")"));
        var group = null;
        profile.allBadges.forEach(function (badge) {
            var id = badge.id;
            if (badge.group !== group) {
                group = badge.group;
                panel.appendChild(element("div", "gm-group", text("groups." + group)));
            }
            var row = element("div", "gm-badge" + (profile.badges.indexOf(id) >= 0 ? " gm-earned" : ""));
            row.appendChild(element("i", "fa-solid " + (ICONS[id] || "fa-award")));
            var label = element("span");
            label.appendChild(element("b", null, text("badge." + id + ".name")));
            label.appendChild(element("small", null, text("badge." + id + ".description")));
            row.appendChild(label);
            panel.appendChild(row);
        });
    }

    function createElements() {
        var styles = element("link");
        styles.rel = "stylesheet";
        styles.href = "/gamification/gamification.css";
        document.head.appendChild(styles);

        button = element("button");
        button.id = "gm-level";
        button.type = "button";
        panel = element("div");
        panel.id = "gm-panel";
        panel.hidden = true;
        button.addEventListener("click", function () {
            panel.hidden = !panel.hidden;
            if (panel.hidden) return;
            render();
            var box = button.getBoundingClientRect();
            panel.style.top = box.bottom + 8 + "px";
            panel.style.right = Math.max(8, window.innerWidth - box.right) + "px";
        });

        var counter = document.getElementById("points").parentElement;
        counter.parentElement.insertBefore(button, counter.nextSibling);
        document.body.appendChild(panel);

        // El editor llama a applyTranslations al cargar y al cambiar de idioma
        var apply = window.applyTranslations;
        window.applyTranslations = function () {
            apply.apply(this, arguments);
            render();
        };
    }

    function onUpdate(update) {
        profile = update.profile;
        render();
        update.newBadges.forEach(function (id) {
            toastr.success(text("newBadge", { name: text("badge." + id + ".name") }));
        });
        if (update.newLevel) toastr.success(text("newLevel", { name: text("levels." + update.newLevel) }));
    }

    function start() {
        fetch("/gamification/me")
            .then(function (response) {
                if (!response.ok) throw new Error("HTTP " + response.status);
                return response.json();
            })
            .then(function (data) {
                profile = data;
                isTeacher = data.teacher === true;
                createElements();
                // El marcador pasa a mostrar el total guardado, no la suma de esta pagina
                socket.off("Points");
                socket.on("Gamification", onUpdate);
                render();

                bindSession();
                var send = window.buildHttpPost;
                window.buildHttpPost = function () {
                    bindSession();
                    return send.apply(this, arguments);
                };
                wrapCompile("compileSolidity");
                wrapCompile("compileVyper");

                // Avisos pendientes, con su propio icono y panel
                var pending = element("script");
                pending.src = "/gamification/pending.js";
                document.body.appendChild(pending);
            })
            // Sin el modulo disponible el editor sigue con su marcador original
            .catch(function (error) { console.log("Gamification disabled: " + error.message); });
    }

    if (document.readyState === "complete") start();
    else window.addEventListener("load", start);
})();
