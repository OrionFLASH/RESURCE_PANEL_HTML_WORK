/* Ресурсная панель v8. Ядро данных (без DOM) + UI-модули (только при наличии document). */
(function () {
  "use strict";
  var RP = (window.RP = window.RP || {});

  var ENVS = ["PROM", "PSI", "IFT"];
  var SEGS = ["ALPHA", "SIGMA"];
  var NONE = "NONE";   // значение фильтра «Без отметки»: у ссылки стенд/сегмент не указан
  var TOOLS = ["decoder", "role"];
  var KEY_ORDER = ["id", "section", "title", "url", "env", "seg", "copy", "icon", "note", "fav", "favHide", "meet", "meetHide", "tool", "check"];

  var HEADER = [
    "/* Данные ресурсной панели. Редактируется вручную или через админку (панель групп → замок).",
    "   Формат (window.RP_LINKS):",
    "   version        — версия формата (сейчас 1)",
    "   sections       — разделы: { id, name, icon }; порядок = порядок вывода",
    "   favorites      — порядок закреплённых в «Избранном» ссылок (id ссылок с fav: true)",
    "   settings       — { favAuto: true } — добирать свободные места избранного самыми частыми по кликам",
    "   links          — ссылки, по одной на строку:",
    "     id       — уникальный идентификатор",
    "     section  — id раздела из sections",
    "     title    — название",
    "     url      — адрес http/https (нужен url или tool)",
    "     env      — стенд: PROM | PSI | IFT (необязательно)",
    "     seg      — сегмент сети: ALPHA | SIGMA (необязательно)",
    "     copy     — код, копируется в буфер при клике (необязательно)",
    "     icon     — имя иконки; иначе иконка раздела (необязательно)",
    "     note     — комментарий в подсказке (необязательно)",
    "     fav      — true: закреплена в «Избранном» (необязательно)",
    "     favHide  — false: показывать и в разделе, пока она в «Избранном» (по умолчанию скрыта)",
    "     meet     — true: встреча Jazz, попадает в полосу «Встречи» (необязательно)",
    "     meetHide — false: показывать встречу и в разделе (по умолчанию скрыта)",
    "     tool     — decoder | role: встроенный инструмент вместо URL (необязательно)",
    "     check    — false: не проверять доступность (необязательно)",
    "   adminScripts   — реестр будущих скриптов, сейчас пуст */"
  ].join("\n");

  // id разделов и ссылок попадают в разметку и селекторы — только безопасные символы
  var ID_RE = /^[a-z0-9_-]+$/i;
  var ID_HINT = "допустимы латиница, цифры, - и _";

  function isObj(x) { return x && typeof x === "object" && !Array.isArray(x); }

  // Проверка данных: errors — критичные, warnings — некритичные.
  function validate(data) {
    var errors = [], warnings = [];
    if (!isObj(data)) return { ok: false, errors: ["Данные не объект"], warnings: warnings };
    var sections = Array.isArray(data.sections) ? data.sections : null;
    var links = Array.isArray(data.links) ? data.links : null;
    if (!sections) errors.push("sections: ожидается массив");
    if (!links) errors.push("links: ожидается массив");
    if (!sections || !links) return { ok: false, errors: errors, warnings: warnings };

    var secIds = {};
    sections.forEach(function (s, i) {
      if (!s || !s.id) { errors.push("Раздел №" + (i + 1) + ": нет id"); return; }
      if (!ID_RE.test(s.id)) errors.push("Раздел №" + (i + 1) + ": id «" + s.id + "» — " + ID_HINT);
      if (secIds[s.id]) errors.push("Дубль id раздела: " + s.id);
      secIds[s.id] = true;
      if (!s.name) errors.push("Раздел " + s.id + ": нет name");
    });

    var ids = {};
    links.forEach(function (l, i) {
      var tag = "Ссылка " + (l && l.id ? l.id : "№" + (i + 1));
      if (!l || !l.id) { errors.push(tag + ": нет id"); return; }
      if (!ID_RE.test(l.id)) errors.push(tag + ": id «" + l.id + "» — " + ID_HINT);
      if (ids[l.id]) errors.push("Дубль id: " + l.id);
      ids[l.id] = true;
      if (!l.title) errors.push(tag + ": нет title");
      if (!secIds[l.section]) errors.push(tag + ": неизвестный раздел «" + l.section + "»");
      if (l.url) {
        if (!/^https?:\/\//i.test(l.url)) errors.push(tag + ": url должен начинаться с http:// или https://");
      } else if (!l.tool) {
        errors.push(tag + ": нужен url или tool");
      }
      if (l.tool && TOOLS.indexOf(l.tool) < 0) errors.push(tag + ": неизвестный tool «" + l.tool + "»");
      if (l.env != null && ENVS.indexOf(l.env) < 0) errors.push(tag + ": недопустимый env «" + l.env + "»");
      if (l.seg != null && SEGS.indexOf(l.seg) < 0) errors.push(tag + ": недопустимый seg «" + l.seg + "»");
    });

    links.forEach(function (l) {
      if (!l || !l.id) return;
      ["fav", "favHide", "meet", "meetHide"].forEach(function (k) {
        if (l[k] != null && typeof l[k] !== "boolean") errors.push("Ссылка " + l.id + ": " + k + " — ожидается true или false");
      });
    });
    if (data.favorites != null && !Array.isArray(data.favorites)) errors.push("favorites: ожидается массив id ссылок");
    (Array.isArray(data.favorites) ? data.favorites : []).forEach(function (id) {
      if (!ids[id]) warnings.push("favorites: нет ссылки с id «" + id + "»");
    });
    if (data.settings != null) {
      if (!isObj(data.settings)) errors.push("settings: ожидается объект");
      else if (data.settings.favAuto != null && typeof data.settings.favAuto !== "boolean") errors.push("settings.favAuto: ожидается true или false");
    }
    // Старый формат (до доработки 1): favoriteSeed превращается в favorites при загрузке (normalize)
    if (data.favoriteSeed != null && !Array.isArray(data.favoriteSeed)) errors.push("favoriteSeed: ожидается массив id ссылок");
    (Array.isArray(data.favoriteSeed) ? data.favoriteSeed : []).forEach(function (id) {
      if (!ids[id]) warnings.push("favoriteSeed: нет ссылки с id «" + id + "»");
    });
    if (data.adminScripts != null && !Array.isArray(data.adminScripts)) warnings.push("adminScripts: ожидается массив");
    (Array.isArray(data.adminScripts) ? data.adminScripts : []).forEach(function (a, i) {
      if (!a || !ID_RE.test(a.id || "") || !a.file) warnings.push("adminScripts №" + (i + 1) + ": нужны id (" + ID_HINT + ") и file");
    });
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  }

  // Ошибки полей формы ссылки (редактор): { title?, url?, section? } — тексты для показа у поля
  function fieldErrors(l, data) {
    var e = {}, secs = (data && data.sections) || [];
    if (!String(l.title || "").trim()) e.title = "Укажите название";
    if (!secs.some(function (s) { return s.id === l.section; })) e.section = "Выберите раздел";
    if (!l.tool) {
      var u = String(l.url || "");
      if (!u.trim()) e.url = "Укажите адрес";
      else if (/\s/.test(u)) e.url = "В адресе не должно быть пробелов";
      else if (!/^https?:\/\//i.test(u)) e.url = "Адрес должен начинаться с http:// или https://";
      else if (!/^https?:\/\/[^\/?#:]+/i.test(u)) e.url = "В адресе нет хоста";
    }
    return e;
  }

  // Уникальный id из названия: транслитерация, латиница/цифры/дефис, до 40 символов
  var TR = { "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "h", "ц": "c", "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "",
    "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya" };
  function slug(text, taken) {
    var t = Array.isArray(taken) ? taken : Object.keys(taken || {});
    var s = String(text || "").toLowerCase().replace(/[а-яё]/g, function (c) { return TR[c]; })
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "link";
    if (t.indexOf(s) < 0) return s;
    for (var n = 2; ; n++) if (t.indexOf(s + "-" + n) < 0) return s + "-" + n;
  }

  // Ссылка в одну строку, ключи в каноничном порядке; кириллица не экранируется.
  function linkLine(l) {
    var o = {};
    KEY_ORDER.forEach(function (k) { if (l[k] !== undefined) o[k] = l[k]; });
    Object.keys(l).forEach(function (k) { if (!(k in o)) o[k] = l[k]; });
    return JSON.stringify(o);
  }

  // Приведение к новому формату (§12): favoriteSeed → favorites + fav:true (без встреч и инструментов);
  // favorites и fav согласуются; settings.favAuto по умолчанию true. Чистая функция, идемпотентна.
  function normalize(data) {
    if (!isObj(data) || !Array.isArray(data.links)) return data;
    var d = JSON.parse(JSON.stringify(data)), byId = {};
    d.links.forEach(function (l) { if (isObj(l) && l.id) byId[l.id] = l; });
    if (d.favorites == null && Array.isArray(d.favoriteSeed)) {
      d.favorites = d.favoriteSeed.filter(function (id) { var l = byId[id]; return !l || (!l.meet && !l.tool); });
    }
    delete d.favoriteSeed;
    if (d.favorites == null) d.favorites = [];
    if (Array.isArray(d.favorites)) {
      var seen = {};
      d.favorites = d.favorites.filter(function (id) { if (seen[id]) return false; seen[id] = true; return true; });
      d.favorites.forEach(function (id) { if (byId[id] && byId[id].fav == null) byId[id].fav = true; });
      d.links.forEach(function (l) { if (isObj(l) && l.fav === true && !seen[l.id]) { d.favorites.push(l.id); seen[l.id] = true; } });
    }
    if (d.settings == null) d.settings = {};
    if (isObj(d.settings) && d.settings.favAuto === undefined) d.settings.favAuto = true;
    return d;
  }

  function serializeLinks(data) {
    data = normalize(data);
    var out = [HEADER, "window.RP_LINKS = {"];
    out.push("  \"version\": " + JSON.stringify(data.version) + ",");
    out.push("  \"sections\": [");
    out.push((data.sections || []).map(function (s) { return "    " + JSON.stringify(s); }).join(",\n"));
    out.push("  ],");
    out.push("  \"favorites\": " + JSON.stringify(data.favorites || []) + ",");
    out.push("  \"settings\": " + JSON.stringify(data.settings || {}) + ",");
    out.push("  \"links\": [");
    out.push((data.links || []).map(function (l) { return "    " + linkLine(l); }).join(",\n"));
    out.push("  ],");
    out.push("  \"adminScripts\": " + JSON.stringify(data.adminScripts || []));
    out.push("};");
    return out.join("\n") + "\n";
  }

  // ---------- URL ----------
  function dec(s) { try { return decodeURIComponent(s.replace(/\+/g, " ")); } catch (e) { return s; } }

  function parseUrl(url) {
    var m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^\/?#@]*@)?([^\/?#:]+)(?::(\d+))?([^?#]*)(?:\?([^#]*))?/i.exec(String(url || ""));
    if (!m) return { host: "", path: url, params: [] };
    var params = [];
    if (m[4]) m[4].split("&").forEach(function (p) {
      if (!p) return;
      var i = p.indexOf("=");
      params.push(i < 0 ? [dec(p), ""] : [dec(p.slice(0, i)), dec(p.slice(i + 1))]);
    });
    return { host: m[1], port: m[2] || "", path: m[3] ? dec(m[3]) : "/", params: params };
  }

  // ---------- Поиск ----------
  var ENV_ALIAS = { PROM: "PROM ПРОМ", PSI: "PSI ПСИ", IFT: "IFT ИФТ" };
  var SEG_ALIAS = { ALPHA: "ALPHA Альфа", SIGMA: "SIGMA Сигма" };

  function match(link, sectionName, query) {
    var tk = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!tk.length) return { hit: true, ranges: [] };
    var hay = [link.title, link.url ? parseUrl(link.url).host : "", sectionName || "",
      link.env ? ENV_ALIAS[link.env] || link.env : "", link.seg ? SEG_ALIAS[link.seg] || link.seg : "",
      link.note || ""].join(" ").toLowerCase();
    var hit = tk.every(function (t) { return hay.indexOf(t) >= 0; });
    if (!hit) return { hit: false, ranges: [] };
    var low = String(link.title || "").toLowerCase(), marks = [];
    tk.forEach(function (t) {
      var i = low.indexOf(t);
      while (i >= 0) { marks.push([i, i + t.length]); i = low.indexOf(t, i + t.length); }
    });
    marks.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var ranges = [];
    marks.forEach(function (m) {
      var last = ranges[ranges.length - 1];
      if (last && m[0] <= last[1]) last[1] = Math.max(last[1], m[1]);
      else ranges.push([m[0], m[1]]);
    });
    return { hit: true, ranges: ranges };
  }

  // ---------- Фильтры «Стенд» / «Сегмент»: «Все» ([]) или несколько конкретных значений ----------
  // val "" — «Все»; иначе значение переключается. Пусто или отмечены все значения — снова «Все» ([]).
  function toggleFilter(sel, val, all) {
    if (!val) return [];
    var out = (sel || []).filter(function (v) { return v !== val; });
    if (out.length === (sel || []).length) out.push(val);
    out = all.filter(function (v) { return out.indexOf(v) >= 0; });
    return out.length === all.length ? [] : out;
  }
  // Ссылка проходит фильтр: «Все» — любая; инструменты — при любом стенде/сегменте
  function passFilter(l, env, seg) {
    if (l.tool) return true;
    return (!env.length || env.indexOf(l.env || NONE) >= 0) && (!seg.length || seg.indexOf(l.seg || NONE) >= 0);
  }

  // ---------- Избранное ----------
  // Закреплённые (fav, кроме встреч): по порядку favorites, затем остальные fav в порядке данных; первые slots — показаны;
  // показанные выстраиваются по числу открытий (больше — левее).
  // favAuto — свободные места добираются самыми частыми по кликам (только clicks > 0; без встреч, инструментов, показанных).
  // st — статусы id → wait|up|down|local|skip по итогам проверки: «down» в избранное не попадает (место отдаётся следующей
  // закреплённой, затем автодобору); остальные статусы, в том числе wait (проверка не завершена), считаются доступными.
  //   -> { shown, pinnedShown, overflow, dropped: id недоступных, которые иначе были бы в избранном }
  function pickFavorites(links, favorites, clicks, slots, favAuto, st) {
    clicks = clicks || {}; st = st || {}; favorites = Array.isArray(favorites) ? favorites : [];
    var byId = {}, pinned = [], used = {}, dropped = [];
    links.forEach(function (l) { byId[l.id] = l; });
    function pin(l) { if (l && l.fav === true && !l.meet && !used[l.id]) { used[l.id] = true; pinned.push(l.id); } }
    favorites.forEach(function (id) { pin(byId[id]); });
    links.forEach(pin);
    var ok = pinned.filter(function (id) { return st[id] !== "down"; });
    pinned.slice(0, slots).forEach(function (id) { if (st[id] === "down") dropped.push(id); });
    var shown = ok.slice(0, slots), overflow = ok.slice(slots), pinnedShown = shown.slice();
    if (favAuto !== false) {
      var on = {}, free = slots - shown.length;
      shown.forEach(function (id) { on[id] = true; });
      links.map(function (l, i) { return { l: l, n: +clicks[l.id] || 0, i: i }; })
        .filter(function (x) { return x.n > 0 && !x.l.meet && !x.l.tool && !on[x.l.id] && overflow.indexOf(x.l.id) < 0; })
        .sort(function (a, b) { return b.n - a.n || a.i - b.i; })
        .forEach(function (x) {
          if (free-- <= 0) return;
          if (st[x.l.id] === "down") { dropped.push(x.l.id); free++; } else shown.push(x.l.id);
        });
    }
    // Порядок показа: чаще открываемые — первыми (закреплённые и добранные вместе); при равенстве — прежний порядок
    shown = shown.map(function (id, i) { return { id: id, n: +clicks[id] || 0, i: i }; })
      .sort(function (a, b) { return b.n - a.n || a.i - b.i; })
      .map(function (x) { return x.id; });
    return { shown: shown, pinnedShown: pinnedShown, overflow: overflow, dropped: dropped };
  }
  // id ссылок, которых нет в разделах: показанные в избранном — закреплённые и добранные по кликам (favHide !== false) —
  // и встречи (meetHide !== false)
  function hiddenInIndex(data, shown) {
    var h = new Set(), byId = {};
    data.links.forEach(function (l) { byId[l.id] = l; if (l.meet && l.meetHide !== false) h.add(l.id); });
    (shown || []).forEach(function (id) { if (byId[id] && byId[id].favHide !== false) h.add(id); });
    return h;
  }

  // ---------- Декодер permission ----------
  function decodePermission(text) {
    var parts = String(text == null ? "" : text).trim().split(",").map(function (p) { return p.trim(); });
    var bin = "";
    parts.reverse().forEach(function (p) {
      if (!/^[0-9a-f]+$/i.test(p)) throw new Error("Некорректный ввод");
      var b = parseInt(p, 16).toString(2);
      while (b.length < 32) b = "0" + b;
      bin += b;
    });
    bin = bin.split("").reverse().join("");
    var bits = [];
    for (var i = 0; i < bin.length; i++) if (bin.charAt(i) === "1") bits.push(i);
    return { binary: bin.replace(/(.{8})(?=.)/g, "$1 "), bits: bits };
  }

  // ---------- Колонки ----------
  // Разбиение на n подряд идущих колонок с минимальной максимальной суммой (динамика).
  function balanceColumns(sizes, n) {
    var m = sizes.length, pre = [0];
    sizes.forEach(function (s, i) { pre.push(pre[i] + s); });
    var INF = Infinity, best = [], cut = [];
    for (var k = 0; k <= n; k++) { best.push([]); cut.push([]); for (var j = 0; j <= m; j++) { best[k].push(INF); cut[k].push(0); } }
    best[0][0] = 0;
    for (k = 1; k <= n; k++) for (j = 0; j <= m; j++) for (var i = 0; i <= j; i++) {
      var v = Math.max(best[k - 1][i], pre[j] - pre[i]);
      if (v < best[k][j]) { best[k][j] = v; cut[k][j] = i; }
    }
    var cols = [], end = m;
    for (k = n; k >= 1; k--) {
      var st = cut[k][end], col = [];
      for (var q = st; q < end; q++) col.push(q);
      cols.unshift(col); end = st;
    }
    return cols;
  }

  RP.core = {
    validate: validate, fieldErrors: fieldErrors, slug: slug, ID_RE: ID_RE, serializeLinks: serializeLinks, parseUrl: parseUrl, match: match,
    toggleFilter: toggleFilter, passFilter: passFilter,
    normalize: normalize, pickFavorites: pickFavorites, hiddenInIndex: hiddenInIndex, decodePermission: decodePermission, balanceColumns: balanceColumns
  };

  // ---------- Набор иконок v8 (из mockups/_shared/icons.js) ----------
  var ICONS = {
    home: '<path d="M3 10h3l2-4 4 8 2-4h3"/>',
    contests: '<rect x="3" y="4" width="14" height="12" rx="2"/><path d="M6 8h5M6 12h8"/>',
    timeline: '<path d="M3 5h8M6 10h10M4 15h7"/>',
    grid: '<rect x="3" y="3" width="6" height="6" rx="1.5"/><rect x="11" y="3" width="6" height="6" rx="1.5"/><rect x="3" y="11" width="6" height="6" rx="1.5"/><rect x="11" y="11" width="6" height="6" rx="1.5"/>',
    params: '<circle cx="5" cy="6" r="2"/><circle cx="15" cy="6" r="2"/><circle cx="10" cy="15" r="2"/><path d="M6.6 7.3 9 13.3M13.4 7.3 11 13.3M7 6h6"/>',
    report: '<rect x="2.5" y="7" width="4" height="6" rx="1"/><rect x="8" y="7" width="4" height="6" rx="1"/><rect x="13.5" y="7" width="4" height="6" rx="1"/><path d="M2 16h16"/>',
    dicts: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H16v12H5.5A1.5 1.5 0 0 0 4 16.5z"/><path d="M4 16.5A1.5 1.5 0 0 0 5.5 18H16"/>',
    checks: '<path d="M10 2.5 16 5v5c0 3.6-2.6 6.4-6 7.5-3.4-1.1-6-3.9-6-7.5V5z"/><path d="m7.3 10 2 2 3.6-4"/>',
    bundle: '<path d="M3 6.5 10 3l7 3.5v7L10 17l-7-3.5z"/><path d="M3 6.5 10 10l7-3.5M10 10v7"/>',
    "export": '<path d="M10 3v10M6 9l4 4 4-4M4 16h12"/>',
    upload: '<path d="M10 14V4M6 8l4-4 4 4M4 16h12"/>',
    search: '<circle cx="9" cy="9" r="5.5"/><path d="M13.2 13.2 17 17"/>',
    log: '<path d="M4 5h12M4 10h12M4 15h8"/>',
    moon: '<path d="M10 3a7 7 0 1 0 7 7 5.5 5.5 0 0 1-7-7Z"/>',
    sun: '<circle cx="10" cy="10" r="3.2"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>',
    lock: '<rect x="4.5" y="9" width="11" height="8" rx="2"/><path d="M7 9V7a3 3 0 0 1 6 0v2"/>',
    unlock: '<rect x="4.5" y="9" width="11" height="8" rx="2"/><path d="M7 9V7a3 3 0 0 1 5.8-1.2"/>',
    logout: '<path d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 6.5 15.5 10 12 13.5M15.5 10H8"/>',
    close: '<path d="M5 5l10 10M15 5 5 15"/>',
    left: '<path d="m12 5-5 5 5 5"/>',
    right: '<path d="m8 5 5 5-5 5"/>',
    down: '<path d="m5 8 5 5 5-5"/>',
    plus: '<path d="M10 4v12M4 10h12"/>',
    minus: '<path d="M4 10h12"/>',
    check: '<path d="m4.5 10.5 3.5 3.5 7.5-8"/>',
    alert: '<path d="M10 3 18 17H2z"/><path d="M10 8.5v4M10 14.8v.1"/>',
    info: '<circle cx="10" cy="10" r="7"/><path d="M10 9v5M10 6.3v.1"/>',
    save: '<path d="M4 4h9.5L16 6.5V16H4z"/><path d="M7 4v4h6V4M7 16v-5h6v5"/>',
    trash: '<path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10"/>',
    file: '<path d="M6 3h5.5L15 6.5V17H6z"/><path d="M11 3v4h4"/>',
    field: '<rect x="3" y="6" width="14" height="8" rx="2"/><path d="M6 10h4"/>',
    tour: '<rect x="3" y="4.5" width="14" height="12" rx="2"/><path d="M3 8.5h14M7 3v3M13 3v3"/>',
    flag: '<path d="M5 17V3.5M5 4h9l-2 3 2 3H5"/>',
    cmd: '<path d="M7 7h6v6H7z"/><path d="M7 7a2 2 0 1 1-2-2 2 2 0 0 1 2 2zM13 7a2 2 0 1 0 2-2M7 13a2 2 0 1 0-2 2M13 13a2 2 0 1 1 2 2"/>',
    fit: '<path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/>',
    edit: '<path d="M12.5 4.5 15.5 7.5 7 16H4v-3z"/>',
    dot: '<circle cx="10" cy="10" r="3" fill="currentColor"/>',
    chat: '<path d="M4 4h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H9l-4 3v-3H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Z"/>',
    video: '<rect x="2.5" y="5" width="10.5" height="10" rx="2"/><path d="m13 9 4.5-2.5v7L13 11"/>',
    mail: '<rect x="2.5" y="4.5" width="15" height="11" rx="2"/><path d="m3 5.5 7 5.5 7-5.5"/>',
    trophy: '<path d="M6 3h8v5a4 4 0 0 1-8 0zM6 5H3.5a2.5 2.5 0 0 0 2.6 3M14 5h2.5a2.5 2.5 0 0 1-2.6 3M10 12v3M7 17h6"/>',
    ticket: '<path d="M3 6a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v2a2 2 0 0 0 0 4v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a2 2 0 0 0 0-4z"/><path d="M12 5v10" stroke-dasharray="1.5 1.8"/>',
    code: '<path d="m7 6-4 4 4 4M13 6l4 4-4 4M11 4 9 16"/>',
    star: '<path d="m10 2.8 2.2 4.6 5 .7-3.6 3.5.9 5-4.5-2.4-4.5 2.4.9-5L2.8 8.1l5-.7z"/>',
    copy: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M13 7V4.5A1.5 1.5 0 0 0 11.5 3h-7A1.5 1.5 0 0 0 3 4.5v7A1.5 1.5 0 0 0 4.5 13H7"/>',
    link: '<path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2L10 5.8M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1.1-1.1"/>',
    refresh: '<path d="M16 10a6 6 0 1 1-1.8-4.3M16 3.5v3.2h-3.2"/>',
    galaxy: '<circle cx="10" cy="10" r="2.2"/><ellipse cx="10" cy="10" rx="7.5" ry="3.2" transform="rotate(-20 10 10)"/><circle cx="16.2" cy="6.6" r="1" fill="currentColor"/><circle cx="4.4" cy="13" r=".8" fill="currentColor"/>'
  };

  // Иконки, которых нет в наборе v8: панель групп и «глаз» видимости
  ICONS.panel = '<rect x="2.5" y="3.5" width="15" height="13" rx="2.5"/><path d="M8 3.5v13M4.8 7h1M4.8 9.6h1M4.8 12.2h1"/>';
  ICONS.eye = '<path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z"/><circle cx="10" cy="10" r="2.3"/>';
  ICONS.up = '<path d="m5 12 5-5 5 5"/>';
  ICONS.eyeoff = '<path d="M8.2 4.7A8 8 0 0 1 10 4.5c5 0 8 5.5 8 5.5a14 14 0 0 1-2.1 2.8M12.7 13.9A7 7 0 0 1 10 15.5c-5 0-8-5.5-8-5.5a14.5 14.5 0 0 1 3.5-4M3.5 3.5l13 13"/>';

  // Смысловые иконки для ссылок и разделов (#24): тот же стиль — сетка 20×20, контур 1.6, скруглённые концы
  var MORE = {
    // IT и инфраструктура
    server: '<rect x="3" y="3.5" width="14" height="5.5" rx="1.5"/><rect x="3" y="11" width="14" height="5.5" rx="1.5"/><path d="M6 6.25h.01M6 13.75h.01M9 6.25h5M9 13.75h5"/>',
    database: '<ellipse cx="10" cy="5" rx="6" ry="2.2"/><path d="M4 5v10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2V5M4 10c0 1.2 2.7 2.2 6 2.2s6-1 6-2.2"/>',
    cloud: '<path d="M6 15.5h8.5a3.5 3.5 0 0 0 .4-7 5 5 0 0 0-9.6 1.2A2.9 2.9 0 0 0 6 15.5Z"/>',
    network: '<rect x="7.5" y="2.5" width="5" height="4" rx="1"/><rect x="2.5" y="13.5" width="5" height="4" rx="1"/><rect x="12.5" y="13.5" width="5" height="4" rx="1"/><path d="M10 6.5v3.5M5 13.5V10h10v3.5"/>',
    cpu: '<rect x="5" y="5" width="10" height="10" rx="1.5"/><rect x="8" y="8" width="4" height="4" rx=".5"/><path d="M8 2.5V5M12 2.5V5M8 15v2.5M12 15v2.5M2.5 8H5M2.5 12H5M15 8h2.5M15 12h2.5"/>',
    terminal: '<rect x="2.5" y="3.5" width="15" height="13" rx="2"/><path d="m6 8 2.5 2L6 12M10.5 12.5H14"/>',
    monitor: '<rect x="2.5" y="3.5" width="15" height="10" rx="1.5"/><path d="M7 17h6M10 13.5V17"/>',
    wifi: '<path d="M3 8a10 10 0 0 1 14 0M5.5 11a6.5 6.5 0 0 1 9 0M8 14a3 3 0 0 1 4 0M10 16.6v.1"/>',
    // Разработка
    braces: '<path d="M7 3.5c-1.7 0-2 .8-2 2v2.3c0 1-.6 1.7-1.5 2.2.9.5 1.5 1.2 1.5 2.2v2.3c0 1.2.3 2 2 2M13 3.5c1.7 0 2 .8 2 2v2.3c0 1 .6 1.7 1.5 2.2-.9.5-1.5 1.2-1.5 2.2v2.3c0 1.2-.3 2-2 2"/>',
    branch: '<circle cx="6" cy="4.5" r="1.8"/><circle cx="6" cy="15.5" r="1.8"/><circle cx="14" cy="7" r="1.8"/><path d="M6 6.3v7.4M14 8.8c0 3-3 3.2-6.6 5.4"/>',
    merge: '<circle cx="6" cy="4.5" r="1.8"/><circle cx="6" cy="15.5" r="1.8"/><circle cx="14.5" cy="11" r="1.8"/><path d="M6 6.3v7.4M6.8 6.2c1 2.8 3.4 4.8 5.9 4.8"/>',
    puzzle: '<path d="M4 6h3a2 2 0 1 1 4 0h3v3a2 2 0 1 1 0 4v3h-3a2 2 0 1 0-4 0H4v-3a2 2 0 1 0 0-4z"/>',
    layers: '<path d="M10 3 17 7l-7 4-7-4z"/><path d="m3 10.5 7 4 7-4M3 14l7 4 7-4"/>',
    // Тестирование и качество
    bug: '<rect x="6" y="6.5" width="8" height="10" rx="4"/><path d="M8 6.5a2 2 0 0 1 4 0M10 9v7.5M6 10H3.5M16.5 10H14M6 14l-2.5 1.5M14 14l2.5 1.5M6.3 7.5 4 6M13.7 7.5 16 6"/>',
    flask: '<path d="M8 3h4M8.5 3v5L4 15.5A1 1 0 0 0 4.9 17h10.2a1 1 0 0 0 .9-1.5L11.5 8V3M6 12.5h8"/>',
    checklist: '<path d="m3.5 5 1.5 1.5L7.5 4M3.5 11l1.5 1.5L7.5 10M10 5.5h6.5M10 11.5h6.5M4.5 16.5h.01M10 16.5h6.5"/>',
    gauge: '<path d="M3.5 14a6.5 6.5 0 1 1 13 0M10 14l3-4.5M5 17h10"/><circle cx="10" cy="14" r="1.2"/>',
    target: '<circle cx="10" cy="10" r="7"/><circle cx="10" cy="10" r="4"/><circle cx="10" cy="10" r="1" fill="currentColor"/>',
    // Данные и отчёты
    folder: '<path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3.5l2 2H16a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15z"/>',
    growth: '<path d="M3 16.5h14M4 13l4-4 3 2.5 5-6M12.5 5.5H16V9"/>',
    // «Гонка героев»
    rocket: '<path d="M10 2.5c3 2 4 5 3.5 9h-7C6 7.5 7 4.5 10 2.5Z"/><path d="M6.5 11.5 4 14l2.8.5M13.5 11.5 16 14l-2.8.5M8.5 14.5 10 17.5l1.5-3"/><circle cx="10" cy="7.5" r="1.3"/>',
    finish: '<path d="M4.5 17.5V3M4.5 3.5h11v8h-11"/><path d="M4.5 3.5h3.7v4H4.5zM11.9 3.5h3.6v4h-3.6zM8.2 7.5h3.7v4H8.2z" fill="currentColor" stroke="none"/>',
    bolt: '<path d="M11 2.5 4.5 11.5H10l-1 6 6.5-9H10z"/>',
    peak: '<path d="m2.5 16.5 5.5-9 3 4.5 2-3 4.5 7.5z"/><path d="M8 7.5V3l3.5 1.2L8 5.4"/>',
    stopwatch: '<circle cx="10" cy="11" r="6"/><path d="M8 2.5h4M10 2.5V5M10 11V8M15.2 5.8l1.3-1.3"/>',
    flame: '<path d="M10 17.5c-3.3 0-5.5-2.3-5.5-5.3 0-3.2 2.5-4.6 3.5-8.7 2 1.4 3 3.2 3 5 1-.6 1.7-1.6 2-2.7 1.6 1.6 2.5 3.8 2.5 6.4 0 3-2.2 5.3-5.5 5.3Z"/><path d="M10 17.5c-1.4 0-2.3-1-2.3-2.3 0-1.5 1.3-2.2 2.3-3.7 1 1.5 2.3 2.2 2.3 3.7 0 1.3-.9 2.3-2.3 2.3Z"/>',
    // Призы
    medal: '<path d="M6.5 2.5 9 8M13.5 2.5 11 8"/><circle cx="10" cy="12.5" r="5"/><path d="m10 10 .9 1.7 1.9.3-1.4 1.3.3 1.9-1.7-.9-1.7.9.3-1.9-1.4-1.3 1.9-.3z"/>',
    gift: '<rect x="3" y="7.5" width="14" height="3.5" rx="1"/><path d="M4.5 11v6h11v-6M10 7.5v9.5M10 7.5C8.5 4 5 4 5.5 6s4.5 1.5 4.5 1.5Zm0 0c1.5-3.5 5-3.5 4.5-1.5S10 7.5 10 7.5Z"/>',
    crown: '<path d="M3 6.5 6.5 10 10 4l3.5 6L17 6.5 15.5 15h-11zM4.5 17.5h11"/>',
    gem: '<path d="M6 3.5h8l3 4-7 9-7-9z"/><path d="M3 7.5h14M8 3.5 7 7.5l3 9 3-9-1-4"/>',
    award: '<circle cx="10" cy="8" r="5"/><circle cx="10" cy="8" r="2.2"/><path d="M7 12 5.5 17.5l2.5-1.3 1.2 1.8.8-4.3M13 12l1.5 5.5-2.5-1.3-1.2 1.8-.8-4.3"/>',
    coin: '<circle cx="10" cy="10" r="7"/><path d="M12.3 7.3A2.6 2.6 0 0 0 10 6.2c-1.4 0-2.4.8-2.4 1.9 0 2.6 4.9 1.3 4.9 3.9 0 1.1-1 1.9-2.5 1.9a2.8 2.8 0 0 1-2.4-1.2M10 4.8v1.4M10 13.9v1.4"/>',
    // Победа
    podium: '<path d="M7 8.5h6V17H7zM2.5 12H7v5H2.5zM13 10.5h4.5V17H13z"/><path d="m10 2.8.8 1.6 1.7.2-1.2 1.2.3 1.7-1.6-.8-1.6.8.3-1.7-1.2-1.2 1.7-.2z"/>',
    laurel: '<path d="M7.5 17C4.5 15.5 3 12.5 3.5 8.5M12.5 17c3-1.5 4.5-4.5 4-8.5"/><path d="M4.2 13.6c1.6-.1 2.6.6 3 1.9-1.5.2-2.6-.4-3-1.9ZM3.4 10.2c1.5.3 2.3 1.3 2.3 2.6-1.4-.3-2.3-1.1-2.3-2.6ZM15.8 13.6c-1.6-.1-2.6.6-3 1.9 1.5.2 2.6-.4 3-1.9ZM16.6 10.2c-1.5.3-2.3 1.3-2.3 2.6 1.4-.3 2.3-1.1 2.3-2.6Z"/><path d="m10 5 1 2 2.1.3-1.5 1.5.4 2.1L10 9.9l-2 1 .4-2.1-1.5-1.5L9 7z"/>',
    sparkle: '<path d="M10 2.5c.6 3.6 1.9 4.9 5.5 5.5-3.6.6-4.9 1.9-5.5 5.5-.6-3.6-1.9-4.9-5.5-5.5 3.6-.6 4.9-1.9 5.5-5.5ZM15.5 13v4M13.5 15h4M4.5 14v2.5M3.2 15.25h2.6"/>',
    thumb: '<path d="M6.5 9v8h-3V9zM6.5 9l3-6c1.5 0 2.3 1 2 2.5L11 8h4.4a1.6 1.6 0 0 1 1.6 1.9l-1.2 5.6a2 2 0 0 1-2 1.5H6.5"/>',
    // Настройка
    gear: '<circle cx="10" cy="10" r="2.2"/><circle cx="10" cy="10" r="5.2"/><path d="M10 2.5v2.3M10 15.2v2.3M2.5 10h2.3M15.2 10h2.3M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6"/>',
    sliders: '<path d="M4 5h5M13 5h3M4 10h2M10 10h6M4 15h7M15 15h1"/><circle cx="11" cy="5" r="2"/><circle cx="8" cy="10" r="2"/><circle cx="13" cy="15" r="2"/>',
    wrench: '<path d="M14.5 3.2a4 4 0 0 0-5 5L3.6 14.1a1.6 1.6 0 0 0 2.3 2.3l5.9-5.9a4 4 0 0 0 5-5l-2.5 2.5-2-.3-.3-2z"/>',
    key: '<circle cx="7" cy="12.5" r="3.5"/><path d="m9.5 10 7-7M14 5.5l2 2M12 7.5l1.5 1.5"/>',
    toggle: '<rect x="2.5" y="6" width="15" height="8" rx="4"/><circle cx="13.5" cy="10" r="2" fill="currentColor"/>',
    // Коммуникации и люди
    phone: '<path d="M5 3h2.5l1.3 3.4-1.7 1.1a8 8 0 0 0 5.4 5.4l1.1-1.7L17 12.5V15a2 2 0 0 1-2.2 2A12.5 12.5 0 0 1 3 5.2 2 2 0 0 1 5 3Z"/>',
    bell: '<path d="M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13zM8.3 17.5a1.8 1.8 0 0 0 3.4 0"/>',
    users: '<circle cx="7.5" cy="7" r="2.8"/><path d="M2.5 16.5a5 5 0 0 1 10 0M12.5 4.4a2.8 2.8 0 0 1 0 5.2M14.5 12a5 5 0 0 1 3 4.5"/>',
    user: '<circle cx="10" cy="7" r="3.2"/><path d="M4 17a6 6 0 0 1 12 0"/>',
    megaphone: '<path d="M3 8v4h2.5l7.5 4V4L5.5 8zM6 12.2 7 17h2l-.8-4M15.5 8a2.5 2.5 0 0 1 0 4"/>',
    // Прочее
    book: '<path d="M10 5.5C8.5 4 6 3.5 3 3.8v11.5c3-.3 5.5.2 7 1.7 1.5-1.5 4-2 7-1.7V3.8c-3-.3-5.5.2-7 1.7Zm0 0V17"/>',
    globe: '<circle cx="10" cy="10" r="7"/><path d="M3 10h14M10 3c2 2 2.8 4.4 2.8 7S12 15 10 17c-2-2-2.8-4.4-2.8-7S8 5 10 3Z"/>',
    pin: '<path d="M10 17.5s-5.5-5-5.5-9a5.5 5.5 0 0 1 11 0c0 4-5.5 9-5.5 9Z"/><circle cx="10" cy="8.5" r="2"/>',
    clock: '<circle cx="10" cy="10" r="7"/><path d="M10 6v4l2.8 1.8"/>',
    bulb: '<path d="M7.5 14.5h5M8 17h4M7.3 12.3a5 5 0 1 1 5.4 0c-.5.5-.7 1.2-.7 2.2H8c0-1-.2-1.7-.7-2.2Z"/>',
    heart: '<path d="M10 16.5S3 12.4 3 7.8a3.6 3.6 0 0 1 7-1.6 3.6 3.6 0 0 1 7 1.6c0 4.6-7 8.7-7 8.7Z"/>',
    building: '<path d="M4 17.5V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v13.5M12 8h3a1 1 0 0 1 1 1v8.5M2.5 17.5h15M6.5 6h.01M9.5 6h.01M6.5 9h.01M9.5 9h.01M6.5 12h.01M9.5 12h.01M14 11h.01M14 14h.01"/>'
  };
  Object.keys(MORE).forEach(function (k) { ICONS[k] = MORE[k]; });

  // Служебные иконки интерфейса: в спрайте остаются (кнопки панели, уже выбранные у ссылок), в выбор иконки не попадают
  var ICON_UI = ["search", "moon", "sun", "lock", "unlock", "logout", "close", "left", "right", "down", "up", "plus", "minus", "check",
    "fit", "dot", "copy", "refresh", "trash", "panel", "eye", "eyeoff"];
  // Тематические блоки выбора иконки (#25): каждая смысловая иконка — ровно в одном блоке
  var ICON_GROUPS = [
    ["IT и инфраструктура", ["server", "database", "cloud", "network", "cpu", "terminal", "monitor", "wifi", "cmd", "galaxy"]],
    ["Разработка", ["code", "braces", "branch", "merge", "puzzle", "layers", "bundle", "edit", "field"]],
    ["Тестирование и качество", ["checks", "bug", "flask", "checklist", "gauge", "target", "alert", "info", "log"]],
    ["Данные и отчёты", ["report", "grid", "timeline", "growth", "params", "dicts", "file", "folder", "export", "upload", "save"]],
    ["Гонка героев", ["rocket", "finish", "flag", "bolt", "peak", "stopwatch", "flame", "contests"]],
    ["Призы", ["trophy", "medal", "gift", "crown", "gem", "award", "coin", "star", "ticket"]],
    ["Победа", ["podium", "laurel", "sparkle", "thumb"]],
    ["Настройка", ["gear", "sliders", "wrench", "key", "toggle"]],
    ["Коммуникации и люди", ["chat", "video", "mail", "phone", "bell", "users", "user", "megaphone"]],
    ["Прочее", ["home", "link", "tour", "book", "globe", "pin", "clock", "bulb", "heart", "building"]]
  ];
  var ICON_LABELS = Object.create(null);
  var PROCESS_ICONS = [
    ["Доступ и аудит", [
      ["audit-trail", "Журнал аудита", "M4 3H14V7M4 3V17H10M7 6H11M7 9H10M7 12H9M13 11L15 9L17 11V14Q17 16 15 17Q13 16 13 14Z"],
      ["role-matrix", "Матрица ролей", "M3 4H17V16H3ZM3 8H17M8 8V16M13 8V16M9.5 11L10.5 12L12 10"],
      ["access-request", "Запрос доступа", "M3 3H12V17H3ZM6 7H9M6 10H9M12 12H18M15 9L18 12L15 15"],
      ["id-badge", "Пропуск сотрудника", "M4 5H16V17H4ZM8 3H12V7H8ZM7 14Q10 10 13 14M10 9A1 1 0 1 0 10 11A1 1 0 1 0 10 9"],
      ["shield-lock", "Защищённый сервис", "M10 2L16 5V10Q16 15 10 18Q4 15 4 10V5ZM8 10H12V14H8ZM9 10V8Q10 6 11 8V10"],
      ["fingerprint", "Биометрия", "M4 10A6 6 0 0 1 16 10M3 13A9 9 0 0 1 17 5M6 14V10A4 4 0 0 1 14 10V13Q14 16 12 18M8 16Q10 13 10 10M9 18Q12 15 12 11"],
      ["alarm-review", "Разбор инцидента", "M3 15L9 4L15 15ZM9 8V11M9 13H9.1M14 6L17 3M15 9H18"],
      ["session-end", "Завершение сеанса", "M9 3H4V17H9M8 10H17M14 7L17 10L14 13M12 3H16V5"],
      ["data-mask", "Маскирование данных", "M3 5H17V15H3ZM6 10H14M8 8L10 12M10 8L8 12M12 8L14 12M14 8L12 12"],
      ["certificate", "Сертификат", "M4 3H16V13H4ZM7 6H13M7 9H10M11 13V18L13 16L15 18V13"],
    ]],
    ["Поставки и эксплуатация", [
      ["deploy-step", "Развёртывание", "M3 12H17V17H3ZM10 13V3M6 7L10 3L14 7M6 15H6.1"],
      ["rollback", "Откат версии", "M7 5L3 9L7 13M3 9H12A4 4 0 0 1 12 17H8"],
      ["pipeline", "Конвейер поставки", "M2 6H6V10H2ZM8 10H12V14H8ZM14 6H18V10H14ZM6 8H10V10M12 12H16V10"],
      ["feature-switch", "Флаг функции", "M4 17V3M4 4H9L11 6H17L15 9L17 12H10L8 10H4"],
      ["build-box", "Сборка пакета", "M3 6L10 3L17 6V14L10 17L3 14ZM3 6L10 9L17 6M10 9V17M7 4L14 7V10"],
      ["service-health", "Здоровье сервисов", "M3 4H17V16H3ZM4 10H7L9 6L11 13L13 10H16"],
      ["node-pool", "Кластер узлов", "M8 2H12V6H8ZM2 13H6V17H2ZM8 13H12V17H8ZM14 13H18V17H14ZM10 6V13M4 13V9H16V13"],
      ["backup-vault", "Резервная копия", "M3 4H17V16H3ZM10 7A3 3 0 1 0 13 10M10 7H13V10M10 9V11H11M5 17V18M15 17V18"],
      ["traffic-route", "Маршрутизация", "M3 10H8Q11 10 12 6L13 4H17M14 2L17 4L14 6M8 10Q11 10 12 14L13 16H17M14 14L17 16L14 18"],
      ["scheduled-job", "Запуск по расписанию", "M3 5H14V16H3ZM3 8H14M6 3V6M11 3V6M12 17L16 11V14H18L14 19V17Z"],
      ["process-queue", "Очередь заданий", "M3 4H11V7H3ZM3 9H11V12H3ZM3 14H11V17H3ZM13 10H18M15 7L18 10L15 13"],
      ["maintenance-window", "Окно обслуживания", "M3 4H17V16H3ZM3 7H17M8 13L12 9M13 9V11H11M7 12L9 14"],
    ]],
    ["Данные и аналитика", [
      ["data-import", "Импорт данных", "M3 4H17V8M3 4V16H17V13M3 8H17M3 12H8M7 4V16M10 11H17M14 8L17 11L14 14"],
      ["data-join", "Сопоставление таблиц", "M7 5A5 5 0 1 0 7 15A5 5 0 0 0 7 5ZM13 5A5 5 0 1 0 13 15A5 5 0 0 0 13 5Z"],
      ["data-flow", "Поток данных", "M3 5Q6 2 9 5V13Q6 16 3 13ZM3 6Q6 9 9 6M11 10H17M15 8L17 10L15 12M12 15H17"],
      ["data-diff", "Сравнение данных", "M3 4H8V16H3ZM12 4H17V16H12ZM5 8H6M5 12H6M14 8H15M14 10H15M14 12H15"],
      ["data-clean", "Очистка данных", "M3 4H11V8L7 12V16L5 15V12L3 8ZM12 12H17M14.5 9.5V14.5M11 16H15"],
      ["data-snapshot", "Снимок данных", "M3 6H6L7 4H13L14 6H17V16H3ZM10 8A3 3 0 1 0 10 14A3 3 0 0 0 10 8"],
      ["trend-compare", "Сравнение динамики", "M3 3V16H17M5 12L8 9L11 11L16 5M5 14L9 12L12 13L16 10"],
      ["pie-chart", "Доли и распределение", "M9 3A7 7 0 1 0 16 10H9ZM12 3V7H16Q15 4 12 3Z"],
      ["heat-map", "Тепловая карта", "M3 3H17V17H3ZM3 8H17M3 12H17M8 3V17M12 3V17M8 8L12 12M12 8L8 12"],
      ["funnel", "Воронка показателей", "M3 4H17M5 7H15M7 10H13M8 13H12M9 16H11"],
      ["pivot-table", "Сводная таблица", "M3 4H17V16H3ZM3 8H17M8 8V16M12 8V16M3 12H12M14 14H16"],
      ["metric-target", "Порог показателя", "M3 16H17M4 14V11M8 14V8M12 14V10M16 14V5M3 6H12"],
    ]],
    ["Задачи и согласования", [
      ["task-inbox", "Входящие задачи", "M3 7L5 4H15L17 7V16H3ZM3 11H7L8 13H12L13 11H17"],
      ["kanban", "Доска задач", "M3 4H17V16H3ZM8 4V16M12 4V16M5 7H6M10 7H10.1M10 10H10.1M14 7H15"],
      ["approval-stamp", "Штамп согласования", "M3 13H17V16H3ZM6 13V10H8L7 6Q7 3 10 3Q13 3 13 6L12 10H14V13M5 18H15"],
      ["review-comment", "Комментарий на проверке", "M3 4H17V14H8L5 17V14H3ZM6 8H14M6 11H11"],
      ["handoff", "Передача работы", "M3 7H16M13 4L16 7L13 10M17 13H4M7 10L4 13L7 16"],
      ["sprint", "Спринт команды", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M10 9L7 13H10V15L13 11H10Z"],
      ["backlog", "Бэклог", "M5 3H16V6H5ZM4 8H15V11H4ZM3 13H14V16H3Z"],
      ["blocker", "Блокирующая задача", "M7 3H13L17 7V13L13 17H7L3 13V7ZM7 10H13"],
      ["milestone", "Контрольная точка", "M3 14H17M10 3L14 7L10 11L6 7ZM10 11V17M5 13V15M15 13V15"],
      ["time-entry", "Учёт времени", "M4 6H16V16H4ZM7 3V6M13 3V6M4 9H16M10 10V13H13"],
      ["priority-rank", "Приоритет задачи", "M3 5H17M3 9H13M3 13H9M3 17H6M15 11V17M13 13L15 11L17 13"],
    ]],
    ["Сервисы и коммуникации", [
      ["support-headset", "Служба поддержки", "M4 11V9A6 6 0 0 1 16 9V11M3 10H6V15H3ZM14 10H17V15H14ZM16 15Q16 18 12 18"],
      ["service-desk", "Заявка в сервис-деск", "M3 4H17V16H3ZM3 8H17M6 11H10M6 13H9M13 12H15M14 11V13"],
      ["knowledge-base", "База знаний", "M3 5Q7 4 10 6Q13 4 17 5V15Q13 14 10 16Q7 14 3 15ZM10 6V16M5 8L8 9M12 9L15 8"],
      ["meeting-room", "Комната встречи", "M3 5H14V15H3ZM14 9L18 7V13L14 11M7 10L9 8L11 10L9 12Z"],
      ["team-org", "Структура команды", "M8 3H12V7H8ZM3 13H7V17H3ZM13 13H17V17H13ZM10 7V10M5 13V10H15V13M9 5H11M4 15H6M14 15H16"],
      ["directory-people", "Справочник сотрудников", "M5 3H17V17H5ZM3 6H6M3 10H6M3 14H6M9 14Q12 10 15 14M12 6A1.5 1.5 0 1 0 12 9A1.5 1.5 0 1 0 12 6"],
      ["message-thread", "Обсуждение задачи", "M3 4H14V12H8L5 15V12H3ZM9 13V15H13L16 17V15H18V8H15M6 7H11M6 9H9"],
      ["announce-note", "Рассылка и объявления", "M3 5H17V15H3ZM3 5L10 10L17 5M5 13L7 11M15 13L13 11"],
      ["office-location", "Офис или площадка", "M4 17H16M5 17V5H12V17M12 9H15V17M7 7H10M7 10H10M7 13H10"],
      ["training-cap", "Курс и обучение", "M2 8L10 4L18 8L10 12ZM5 10V14Q10 18 15 14V10M17 9V15"],
      ["customer-contact", "Связь с клиентом", "M3 5H17V15H3ZM11 8H15M11 11H15M5 13Q7 10 9 13M7 7A1 1 0 1 0 7 9A1 1 0 1 0 7 7"],
      ["feedback-loop", "Цикл обратной связи", "M4 9A6 6 0 0 1 14 5L16 7M16 3V7H12M16 11A6 6 0 0 1 6 15L4 13M4 17V13H8"],
    ]],
    ["Документы и финансы", [
      ["signed-document", "Подписанный документ", "M4 3H12L16 7V17H4ZM12 3V7H16M7 8H10M7 11H11M8 14L10 15L13 12"],
      ["contract", "Договор", "M4 3H16V17H4ZM7 6H13M7 9H13M7 13H9M11 15L15 11"],
      ["document-stack", "Комплект документов", "M3 4H13V15H3ZM7 17H17V7M6 7H10M6 10H10M6 12H9"],
      ["folder-share", "Общая папка", "M3 5H8L10 7H17V16H3ZM7 12H13M11 10L13 12L11 14"],
      ["archive-box", "Архив документов", "M3 4H17V8H3ZM4 8H16V17H4ZM8 11H12"],
      ["invoice", "Счёт на оплату", "M5 3H15V17L12 15L10 17L8 15L5 17ZM8 6H12M8 9H12M8 12H10"],
      ["budget", "Бюджет", "M3 5H17V15H3ZM17 8H12V12H17M14 10H14.1M5 7H7"],
      ["payments", "Платежи", "M3 5H17V15H3ZM3 8H17M6 12H9M12 12H14"],
      ["calculator", "Калькулятор", "M5 3H15V17H5ZM7 5H13V8H7ZM8 11H8.1M12 11H12.1M8 14H8.1M12 14H12.1"],
      ["reconcile", "Сверка документов", "M3 4H8V16H3ZM12 4H17V16H12ZM6 10H14M12 8L14 10L12 12"],
      ["policy", "Регламент и правила", "M3 4H17V16H3ZM6 7H14M6 10H14M6 13H11M3 5L1 7M17 15L19 13"],
      ["receipt-check", "Подтверждение оплаты", "M4 3H14V9M4 3V17L7 15L10 17M7 6H11M7 9H10M11 13L13 15L17 11"],
    ]],
  ];
  var WORKFLOW_ICONS = [
    ["IT и инфраструктура", [
      ["load-balancer", "Балансировщик нагрузки", "M2.5 10H7M7 7H12V13H7ZM12 9L16 5M12 11L16 15M14 5H17V8M14 15H17V12"],
      ["switch-ports", "Сетевой коммутатор", "M2.5 6H17.5V14H2.5ZM5 9H7V11H5ZM9 9H11V11H9ZM13 9H15V11H13Z"],
      ["storage-array", "Массив дисков", "M3 4H17V8H3ZM3 12H17V16H3ZM6 6H6.1M6 14H6.1M11 6H15M11 14H15"],
      ["cloud-sync", "Синхронизация с облаком", "M5 13H4A2.5 2.5 0 0 1 4 8H5A4.5 4.5 0 0 1 13.6 7A3 3 0 0 1 17 11H15M7 13A3 3 0 0 1 12.5 12L13 13M13 11V13H11M13 15A3 3 0 0 1 7.5 16L7 15M7 17V15H9"],
      ["service-map", "Карта сервисов", "M8 3H12V7H8ZM3 12H7V16H3ZM13 12H17V16H13ZM10 7V10M5 12V10H15V12"],
      ["memory-dimm", "Оперативная память", "M2.5 5H17.5V14H2.5ZM5 8H7V11H5ZM9 8H11V11H9ZM13 8H15V11H13ZM5 14V16M9 14V16M13 14V16"],
      ["disk-mount", "Подключение хранилища", "M4 5H16L18 12V16H2V12ZM2 12H18M5 14H5.1M8 14H8.1M10 8V3M8 5L10 3L12 5"],
      ["dns-record", "Запись DNS", "M3 4H17V16H3ZM3 8H17M6 12H8M10 12H14M6 13H6.1"],
      ["endpoint", "Узел сети", "M10 3A7 7 0 1 0 10 17A7 7 0 0 0 10 3ZM10 6A4 4 0 1 0 10 14A4 4 0 0 0 10 6ZM10 10H10.1"],
    ]],
    ["Разработка", [
      ["pull-request", "Запрос на слияние", "M5 6V14M5 3A1.5 1.5 0 1 0 5 6A1.5 1.5 0 0 0 5 3ZM5 14A1.5 1.5 0 1 0 5 17A1.5 1.5 0 0 0 5 14ZM15 14V8L12 5M12 8V5H15M15 14A1.5 1.5 0 1 0 15 17A1.5 1.5 0 0 0 15 14Z"],
      ["commit-point", "Коммит", "M2 10H7M13 10H18M10 7A3 3 0 1 0 10 13A3 3 0 0 0 10 7Z"],
      ["code-file", "Файл с кодом", "M4 3H11L16 8V17H4ZM11 3V8H16M8 10L6 12L8 14M12 10L14 12L12 14"],
      ["api-plug", "Интеграция API", "M4 4L7 7M7 4L4 7M5 8L9 4L12 7L8 11ZM9 10L14 15M12 16L16 12M14 16L17 13"],
      ["regex", "Регулярное выражение", "M3 14H3.1M10 5V14M6 7L14 12M6 12L14 7M16 5V14"],
      ["diff-lines", "Изменения в коде", "M3 4H17V16H3ZM3 8H17M6 11H9M7.5 9.5V12.5M11 13H14"],
      ["sdk-kit", "Комплект SDK", "M3 7H17V16H3ZM7 7V4H13V7M8 10L6 12L8 14M12 10L14 12L12 14"],
      ["syntax-tree", "Дерево выражений", "M10 4V6M10 6L5 11M10 6L15 11M3 11H7V15H3ZM13 11H17V15H13ZM8 2H12V5H8Z"],
      ["webhook-event", "Входящее событие", "M7 15A3 3 0 1 1 4 10M13 15A3 3 0 1 0 16 10M8 8A3 3 0 1 1 12 8M5 12L9 5M11 5L15 12M7 15H13"],
      ["dependency", "Зависимости пакета", "M3 4H8V9H3ZM12 11H17V16H12ZM8 6H14V11M12 9L14 11L16 9"],
    ]],
    ["Тестирование и качество", [
      ["test-case", "Тестовый сценарий", "M4 3H16V17H4ZM7 7L8 8L10 6M7 12L8 13L10 11M12 7H14M12 12H14"],
      ["test-suite", "Набор тестов", "M3 5H14V15H3ZM6 17H17V7M6 10L8 12L11 8"],
      ["coverage-map", "Покрытие тестами", "M3 3H17V17H3ZM3 8H17M3 12H17M8 3V17M12 3V17M4.5 4.5L6.5 6.5M6.5 4.5L4.5 6.5M13.5 13.5L15.5 15.5"],
      ["regression-run", "Регрессионный прогон", "M16 8A6 6 0 1 0 16 12M16 4V8H12M8 10L10 12L13 9"],
      ["acceptance", "Приёмочное тестирование", "M3 5H17V15H3ZM3 8H17M6 11L9 14L14 9"],
      ["load-test", "Нагрузочный тест", "M3 14A7 7 0 0 1 17 14M10 14L14 8M6 12L5 11M10 9V7M15 12L16 11"],
      ["test-sandbox", "Песочница тестирования", "M3 13L6 8L9 11L13 5L17 13V16H3ZM10 13H13"],
      ["qa-screenshot", "Снимок проверки", "M3 5H17V15H3ZM6 12L8 10L10 12L13 8L16 12M7 7H7.1"],
      ["defect-triage", "Разбор дефектов", "M3 4H17L12 10V16L8 14V10ZM7 6H13M13 13L16 16M16 13L13 16"],
      ["trace-view", "Трассировка", "M3 7H7L10 13H17M10 7H17M3 13H7M5 5V15M15 5V15"],
    ]],
    ["Данные и отчёты", [
      ["report-calendar", "Отчёт за период", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M6 13V11M10 13V10M14 13V12"],
      ["report-delivery", "Рассылка отчёта", "M5 3H15V10M5 3V17H10M8 7H12M8 10H10M11 13H18M15 10L18 13L15 16"],
      ["chart-bars", "Столбчатая диаграмма", "M3 4V16H17M6 15V11H8V15M10 15V7H12V15M14 15V10H16V15"],
      ["chart-scatter", "Диаграмма рассеяния", "M3 4V16H17M6 12H6.2M8 9H8.2M10 12H10.2M12 8H12.2M14 10H14.2M16 6H16.2"],
      ["table-lookup", "Поиск в таблице", "M3 4H16V8M3 4V16H8M3 8H16M3 12H8M7 4V16M13 9A3 3 0 1 0 13 15A3 3 0 0 0 13 9ZM15.2 14.2L18 17"],
      ["report-total", "Итоги и суммы", "M4 3H15V17H4ZM12 7H7L10 10L7 13H12"],
      ["ranking-board", "Таблица рейтинга", "M3 4H17V16H3ZM3 8H17M7 8V16M10 11H14M10 14H13"],
      ["report-print", "Печать отчёта", "M6 7V3H14V7M5 14H3V7H17V14H15M6 11H14V17H6ZM14 9H14.1"],
    ]],
    ["Гонка героев", [
      ["race-helmet", "Шлем гонщика", "M3 12V10A7 7 0 0 1 17 10V13H11L8 10H3M3 12L6 16H14V13M12 8H16"],
      ["race-car", "Гоночный автомобиль", "M3 13V10L6 9L8 6H13L15 9L17 10V13ZM6 13A1.5 1.5 0 1 0 6 16A1.5 1.5 0 0 0 6 13ZM14 13A1.5 1.5 0 1 0 14 16A1.5 1.5 0 0 0 14 13ZM6 9H15"],
      ["race-track", "Гоночная трасса", "M7 3H13A5 5 0 0 1 18 8V12A5 5 0 0 1 13 17H7A5 5 0 0 1 2 12V8A5 5 0 0 1 7 3ZM7 6H13A2 2 0 0 1 15 8V12A2 2 0 0 1 13 14H7A2 2 0 0 1 5 12V8A2 2 0 0 1 7 6Z"],
      ["speed-lines", "Ускорение", "M3 7H9M5 10H8M3 13H9M10 15L15 10L10 5M14 15L19 10L14 5"],
      ["race-start", "Старт гонки", "M3 4H17V11H3ZM7 11V17M13 11V17M6 7.5H6.1M10 7.5H10.1M14 7.5H14.1"],
      ["lap-counter", "Счётчик кругов", "M16 8A6 6 0 1 0 16 12M16 4V8H12M10 8V12M8.5 12H11.5"],
      ["race-checkpoint", "Отметка маршрута", "M3 16L7 12L11 15L17 9M11 4A2 2 0 0 0 7 4Q7 6 9 9Q11 6 11 4ZM9 4H9.1"],
      ["race-baton", "Эстафетная палочка", "M4 12L12 4L16 8L8 16ZM7 9L11 13M10 6L14 10M2 8L4 6M13 16L16 13"],
      ["race-pit", "Пит-стоп", "M3 16V8L10 4L17 8V16M3 16H17M7 16V10H13V16M8 13H12"],
      ["race-pacer", "Ведущий темп", "M4 15L7 12L10 14L15 7M13 7H15V9M5 6H10M5 9H8M3 16H17"],
      ["race-banner", "Финишная арка", "M3 17V5H17V17M3 7H17M6 5V7M10 5V7M14 5V7M5 14H7M13 14H15"],
    ]],
    ["Призы", [
      ["prize-envelope", "Конверт с призом", "M3 6H17V16H3ZM3 6L10 11L17 6M10 12V14M9 13H11"],
      ["prize-voucher", "Подарочный сертификат", "M3 4H17V16H3ZM6 8H10M6 11H9M13 7L14 9L16 9L14.5 10.5L15 12.5L13 11.5L11 12.5L11.5 10.5L10 9H12Z"],
      ["prize-token", "Наградной жетон", "M10 3L15 5L17 10L15 15L10 17L5 15L3 10L5 5ZM10 7V13M7 10H13"],
      ["prize-rosette", "Наградная розетка", "M10 3L12 4L14 4L15 6L15 8L14 10L12 11H8L6 10L5 8V6L6 4H8ZM7 11L6 17L10 15L14 17L13 11"],
      ["prize-ribbon", "Памятная лента", "M5 3H15L13 8H7ZM7 8V17L10 15L13 17V8M10 10V13"],
      ["prize-box", "Набор подарков", "M7 5H15V13H7ZM3 9H7M3 9V17H11V13M7 8H15M11 5V13M3 12H7"],
      ["prize-bouquet", "Букет", "M7 9A2.5 2.5 0 1 0 7 4A2.5 2.5 0 0 0 7 9ZM13 9A2.5 2.5 0 1 0 13 4A2.5 2.5 0 0 0 13 9ZM6 9L10 17L14 9M7 13H13"],
      ["prize-megacup", "Переходящий кубок", "M5 4H15V8Q15 12 10 13Q5 12 5 8ZM5 6H3V8L5 9M15 6H17V8L15 9M10 13V16M7 16H13M8 7H12"],
      ["prize-points", "Бонусные баллы", "M6 6A3 3 0 1 0 6 12A3 3 0 0 0 6 6ZM14 8A3 3 0 1 0 14 14A3 3 0 0 0 14 8ZM6 8V10M5 9H7M13 11H15"],
      ["prize-vitrine", "Витрина призов", "M3 4H17V16H3ZM3 12H17M8 12V9H12V12M10 5L11.5 7L10 9L8.5 7Z"],
    ]],
    ["Победа", [
      ["first-place", "Первое место", "M5 16H15M7 16V7L10 4H12V16M7 9L10 7V16"],
      ["victory-confetti", "Конфетти", "M4 16L7 7L13 13ZM10 5L11 3M13 6L16 4M14 9H17M5 11L9 15"],
      ["victory-raised", "Руки победителя", "M4 9L7 12H13L16 9M3 5L4 9M17 5L16 9M8 12V16M12 12V16M8 7L10 5L12 7L10 9Z"],
      ["victory-fanfare", "Фанфары", "M3 8L5 6L12 13L10 15ZM5 6L11 5L13 3L17 7L15 9L14 15L12 13"],
      ["goal-reached", "Цель достигнута", "M3 15H17M5 15V12H8V9H11V6H14V3M12 3H14V5M8 7L10 9L13 6"],
      ["record-break", "Новый рекорд", "M3 15V5M3 15H17M6 12L9 8L12 10L16 4M13 4H16V7"],
      ["win-streak", "Серия побед", "M3 13L6 10L9 13L12 8L15 10L17 6M15 6H17V8M4 16H16"],
      ["personal-best", "Личный рекорд", "M3 4H17V16H3ZM7 12L9 10L11 11L14 7M12 7H14V9"],
      ["team-win", "Победа команды", "M10 4A2 2 0 1 0 10 8A2 2 0 0 0 10 4ZM4 7A1.5 1.5 0 1 0 4 10A1.5 1.5 0 0 0 4 7ZM16 7A1.5 1.5 0 1 0 16 10A1.5 1.5 0 0 0 16 7ZM6 16V13Q10 9 14 13V16M2 15V13L5 12M18 15V13L15 12"],
      ["celebration-toast", "Поздравление", "M4 4H8L7 10Q6 13 4 11ZM7 12L5 16M3 16H8M12 4H16V11Q14 13 13 10ZM13 12L15 16M12 16H17"],
      ["win-banner", "Знамя победителя", "M4 3V17M4 4H16V12H4M8 8L10 10L13 6"],
      ["trophy-desk", "Доска достижений", "M3 4H17V16H3ZM7 7H13V10L10 12L7 10ZM10 12V14"],
      ["achievement-mountain", "Взятая вершина", "M3 16L10 5L17 16ZM10 5V2H15L13 4H10M7 10L10 12L13 10"],
      ["champion-stripes", "Знаки отличия", "M4 5L10 9L16 5M4 9L10 13L16 9M4 13L10 17L16 13"],
      ["season-finale", "Финал сезона", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M8 12L10 10L12 12L10 14Z"],
    ]],
    ["Настройка", [
      ["settings-profile", "Профиль настроек", "M3 4H17V16H3ZM8 4V16M5 9H6M10 8H15M10 12H15M12 7V9M14 11V13"],
      ["display-scale", "Масштаб интерфейса", "M3 4H17V16H3ZM6 11L8 7L10 11M7 10H9M12 9L14 6L16 9M13 8H15"],
      ["appearance-brush", "Оформление и цвета", "M9 11L15 3L17 5L11 13M9 11Q5 10 5 13Q5 16 2 17H7Q10 17 11 13"],
      ["palette", "Палитра", "M10 3A7 7 0 1 0 10 17Q13 17 12 15Q11 13 14 13H15Q17 13 17 10A7 7 0 0 0 10 3ZM6 8H6.1M9 6H9.1M13 7H13.1M6 12H6.1"],
      ["notification-rules", "Правила уведомлений", "M3 11H10L9 8V7A2.5 2.5 0 0 0 4 7V8ZM6 14H7M12 6H17M12 10H17M12 14H17M14 5V7M15 9V11"],
      ["config-import", "Импорт настроек", "M3 5H9L11 7H17V16H3ZM10 4V12M7 9L10 12L13 9"],
      ["config-export", "Экспорт настроек", "M3 7H17V16H3ZM10 12V3M7 6L10 3L13 6"],
      ["config-reset", "Сброс настроек", "M6 5L3 8L6 11M3 8H11A4 4 0 0 1 11 16H7M12 5H16M14 3V7"],
      ["keyboard-map", "Сочетания клавиш", "M2 5H18V15H2ZM5 8H5.1M8 8H8.1M12 8H12.1M15 8H15.1M5 11H5.1M8 12H12M15 11H15.1"],
      ["language-choice", "Язык интерфейса", "M3 5H11M7 3V5M5 8Q6 11 9 13M9 5Q8 11 4 14M11 16L14 8L17 16M12 13H16"],
      ["layout-panels", "Расположение панелей", "M3 4H17V16H3ZM8 4V16M8 9H17M11 12H14"],
      ["theme-contrast", "Контраст оформления", "M10 3A7 7 0 1 0 10 17A7 7 0 0 0 10 3ZM10 3V17M10 6L14 9M10 10L14 13"],
      ["rule-builder", "Настройка правил", "M3 5H9V9H3ZM11 11H17V15H11ZM9 7H14V11M5 14H8"],
      ["preferences-match", "Параметры по шаблону", "M3 4H12V16H3ZM6 7H9M6 10H9M13 10L15 12L18 8M14 15H17"],
    ]],
    ["Коммуникации и люди", [
      ["chat-direct", "Личное сообщение", "M3 4H17V13H9L5 17V13H3ZM6 8H14M6 10H11"],
      ["chat-mention", "Упоминание в чате", "M3 4H17V14H9L5 17V14H3ZM10 7A3 3 0 1 0 12 12M11 8V10Q12 11 13 10Q13 7 10 7ZM11 8A1.3 1.3 0 1 0 11 10"],
      ["video-offline", "Видеосвязь выключена", "M3 6H13V14H3ZM13 9L17 7V13L13 11M3 3L17 17"],
      ["team-lead", "Руководитель команды", "M10 4A2 2 0 1 0 10 8A2 2 0 0 0 10 4ZM5 16V13Q10 9 15 13V16ZM3 7L4 6L5 7M15 7L16 6L17 7"],
      ["invite-person", "Приглашение участника", "M8 4A2.5 2.5 0 1 0 8 9A2.5 2.5 0 0 0 8 4ZM3 16V14Q8 9 13 14V16M15 6V12M12 9H18"],
      ["conversation-pin", "Закреплённое обсуждение", "M3 4H17V13H9L5 16V13H3ZM8 7H12M9 7V9L8 10H12L11 9V7M10 10V12"],
      ["voice-note", "Голосовое сообщение", "M3 5H17V14H9L5 17V14H3ZM6 9V11M9 7V13M12 8V12M15 9V11"],
      ["calendar-invite", "Приглашение на встречу", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M8 12H12M10 10V14"],
      ["contact-card", "Карточка контакта", "M3 5H17V15H3ZM7 7A1.5 1.5 0 1 0 7 10A1.5 1.5 0 0 0 7 7ZM5 13Q7 10 9 13M11 8H15M11 11H14"],
      ["mention-bell", "Оповещение об упоминании", "M4 13H14L13 10V8A4 4 0 0 0 9 4A4 4 0 0 0 5 8V10ZM8 16H10M15 4L17 6M16 9H18"],
      ["human-handoff", "Передача контакта", "M6 4A2 2 0 1 0 6 8A2 2 0 0 0 6 4ZM2 15V13Q6 9 10 13M10 9H17M14 6L17 9L14 12"],
    ]],
    ["Прочее", [
      ["bookmark", "Закладка", "M5 3H15V17L10 14L5 17Z"],
      ["compass", "Компас", "M10 3A7 7 0 1 0 10 17A7 7 0 0 0 10 3ZM13 7L11 11L7 13L9 9Z"],
      ["map-fold", "Карта", "M3 5L7 3L13 5L17 3V15L13 17L7 15L3 17ZM7 3V15M13 5V17"],
      ["hourglass", "Песочные часы", "M5 3H15M5 17H15M6 3V6L10 10L14 6V3M6 17V14L10 10L14 14V17"],
      ["signpost", "Указатель", "M10 3V17M4 5H14L17 8L14 11H4ZM6 17H14"],
      ["keyhole", "Ключевое место", "M6 3H14V17H6ZM10 7A2 2 0 0 0 9 10L8 13H12L11 10A2 2 0 0 0 10 7Z"],
      ["umbrella", "Зона ответственности", "M3 10A7 7 0 0 1 17 10ZM10 3V15Q12 18 14 15"],
      ["inbox-tray", "Лоток для документов", "M3 11L5 6H15L17 11V16H3ZM3 11H7L8 13H12L13 11H17M7 8H13"],
      ["paperclip", "Вложение", "M5 11L11 5A3 3 0 0 1 15 9L8 16A4 4 0 0 1 3 10L10 3M6 12L12 6"],
    ]],
    ["Доступ и аудит", [
      ["key-rotate", "Смена ключа", "M12 5A4 4 0 1 0 15 9H9V11H7V13H4V10L9 5M13 7H13.1M15 13V17H11M15 17A4 4 0 0 0 9 15"],
      ["access-granted", "Доступ подтверждён", "M10 3L16 5V10Q16 14 10 17Q4 14 4 10V5ZM7 10L9 12L13 8"],
      ["access-expiry", "Истечение доступа", "M3 8H10V15H3ZM4 8V6A2.5 2.5 0 0 1 9 6V8M14 11A3 3 0 1 0 14 17A3 3 0 0 0 14 11ZM14 12.5V14H15"],
      ["sign-in-log", "История входов", "M3 3H13V8M3 3V17H13V13M6 7H9M6 10H8M10 11H18M15 8L18 11L15 14"],
      ["security-scan", "Проверка безопасности", "M10 3L16 5V9M4 5V11Q4 15 10 17M4 5L10 3M12.5 8.5A3 3 0 1 0 12.5 14.5A3 3 0 0 0 12.5 8.5ZM15 14L17 17"],
      ["privacy-screen", "Конфиденциальный экран", "M3 4H17V14H3ZM7 17H13M10 14V17M5 7L15 11M5 11L15 7"],
      ["two-factor", "Двухфакторный вход", "M3 4H10V16H3ZM5 7H8M5 12H8M12 10L14 12L18 7"],
      ["incident-lock", "Блокировка сеанса", "M4 9H16V16H4ZM7 9V6A3 3 0 0 1 13 6V9M8 12L12 14M12 12L8 14"],
      ["guest-access", "Гостевой доступ", "M3 3H10V17H3ZM7 10H7.1M13 6A2 2 0 1 0 13 10A2 2 0 0 0 13 6ZM11 15Q14 11 17 15"],
    ]],
    ["Поставки и эксплуатация", [
      ["release-branch", "Ветка релиза", "M5 5V15M5 9H10L14 5M13 9L16 10V15H10V10ZM5 3A1 1 0 1 0 5 5A1 1 0 0 0 5 3ZM5 15A1 1 0 1 0 5 17A1 1 0 0 0 5 15Z"],
      ["uptime-monitor", "Мониторинг доступности", "M3 4H17V14H3ZM7 17H13M10 14V17M5 10H7L9 7L11 12L13 9H15"],
      ["error-budget", "Бюджет ошибок", "M3 4H17V16H3ZM3 8H17M6 12H14M6 14H11M13 5H14.5"],
      ["runbook", "Инструкция дежурного", "M3 5H9L10 7L11 5H17V15H11L10 17L9 15H3ZM10 7V17M5 9H8M12 9H15M5 12H8M12 12H15"],
      ["version-pin", "Фиксация версии", "M3 5H12L17 10L12 15H3ZM6 9H6.1M10 8L13 11M13 8L10 11"],
      ["deployment-ring", "Кольцо раскатки", "M10 3A7 7 0 1 0 10 17A7 7 0 0 0 10 3ZM10 3V6M17 10H14M10 17V14M3 10H6M10 7L13 10L10 13L7 10Z"],
      ["capacity-plan", "Планирование мощности", "M3 16H17M5 16V11H8V16M10 16V8H13V16M14 16V5H17M3 7H8"],
    ]],
    ["Данные и аналитика", [
      ["schema-inspect", "Проверка схемы", "M3 4H17V16H3ZM3 8H17M8 8V16M12 11L13 12L15 10"],
      ["stream-topic", "Поток событий", "M3 6H6M3 10H9M3 14H6M10 6L14 10L10 14M13 6L17 10L13 14"],
      ["cohort-chart", "Когортный анализ", "M3 4H17V16H3ZM3 8H17M8 8V16M3 12H17M10 10H15M10 14H12"],
      ["stat-average", "Среднее значение", "M3 4V16H17M5 12L8 7L12 12L16 8M5 10H17"],
      ["database-check", "Проверка базы данных", "M3 5Q7 2 11 5V14Q7 17 3 14ZM3 5Q7 8 11 5M3 9Q7 12 11 9M12 13L14 15L17 11"],
      ["data-lineage", "Происхождение данных", "M3 5H7V9H3ZM13 11H17V15H13ZM7 7H10V13H13M11 11L13 13L11 15"],
      ["chart-boxplot", "Диаграмма размаха", "M3 15H17M6 5V9M6 12V14M4 9H8V12H4ZM14 3V7M14 10V13M12 7H16V10H12Z"],
    ]],
    ["Задачи и согласования", [
      ["task-due", "Срок задачи", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M10 10V12.5L12 13.5"],
      ["task-reopen", "Повторное открытие задачи", "M4 4H15V8M15 12V16H4V4M7 9L9 7L11 9M9 7V13H12"],
      ["decision-tree", "Дерево решений", "M9 3H12V6H9ZM10.5 6V10M5 10H16M5 10V13M16 10V13M3 13H7V17H3ZM14 13H18V17H14Z"],
      ["sign-off", "Подтверждение готовности", "M4 4H16V16H4ZM7 9L9 11L13 7M7 13H13"],
      ["delegation", "Делегирование задачи", "M3 5H9V13H3ZM5 8H7M5 10H7M10 10H17M14 7L17 10L14 13"],
      ["decision-note", "Протокол решения", "M4 3H16V13L12 17H4ZM12 17V13H16M7 7H13M7 10H11"],
      ["estimate", "Оценка задачи", "M3 4H17V16H3ZM3 8H17M6 11L8 13L11 10M13 11H15M13 13H15"],
      ["depend-tasks", "Связанные задачи", "M3 4H9V10H3ZM11 10H17V16H11ZM6 10V13H11M13 7H16M14.5 5.5V8.5"],
    ]],
    ["Сервисы и коммуникации", [
      ["ticket-escalate", "Эскалация заявки", "M3 6H17V15H3ZM6 10H10M6 12H9M14 12V5M12 7L14 5L16 7"],
      ["faq", "Частые вопросы", "M3 4H17V14H9L5 17V14H3ZM8 7Q10 5 12 7Q12 8 10 9V10M10 12H10.1"],
      ["training-plan", "План обучения", "M4 3H16V17H4ZM7 7H13M7 10L8 11L10 9M7 14H13"],
      ["service-cart", "Каталог услуг", "M3 4H17V8H3ZM4 8V16H16V8M8 11H12M10 9V13"],
      ["room-booking", "Бронирование переговорной", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M7 12H12M12 11L15 10V14L12 13"],
      ["community", "Сообщество", "M10 3L12 6L10 9L8 6ZM5 8L7 11L5 14L3 11ZM15 8L17 11L15 14L13 11ZM7 15Q10 18 13 15"],
      ["onboarding", "Адаптация сотрудника", "M3 16V5H13V9M7 5V3H10V5M6 8H10M6 11H8M11 13H17M14 10L17 13L14 16"],
    ]],
    ["Документы и финансы", [
      ["expense-report", "Отчёт по расходам", "M4 3H12L16 7V17H4ZM12 3V7H16M7 7H10M7 10H13M7 13H9M11 14H13"],
      ["bank-transfer", "Банковский перевод", "M3 7L10 3L17 7ZM5 8V12M10 8V12M15 8V10M3 14H9M11 14H18M15 11L18 14L15 17"],
      ["budget-limit", "Лимит бюджета", "M3 5H17V15H3ZM3 8H17M6 12H12M12 10V14M14 12H15"],
      ["purchase-order", "Заказ поставщику", "M4 3H16V17H4ZM7 6H13M7 9H12M7 12H10M12 13H15M13.5 11.5V14.5"],
      ["document-history", "История документа", "M4 3H15V8M4 3V17H9M7 6H12M7 9H10M13 10A3.5 3.5 0 1 0 13 17A3.5 3.5 0 0 0 13 10ZM13 11.5V14H15"],
      ["digital-sign", "Электронная подпись", "M4 3H16V10M4 3V17H11M7 7H13M7 10H10M7 14Q9 11 11 14M12 15L16 11L18 13L14 17H12Z"],
      ["period-close", "Закрытие периода", "M3 5H17V16H3ZM3 8H17M6 3V6M14 3V6M8 12L10 14L14 10"],
    ]],
  ];
  var THEME_ICONS = [
    ["Герои продаж", [
      ["sales-hero-mask", "Герой продаж в маске", "M3 7Q10 2 17 7L16 11Q14 14 11 11H9Q6 14 4 11ZM6 8L8 9M12 9L14 8M8 15Q10 17 12 15"],
      ["sales-hero-cape", "Плащ героя", "M8 3H12L14 7L17 16Q10 13 3 17L6 7ZM6 7Q10 10 14 7M8 11L7 14"],
      ["sales-shield", "Щит героя продаж", "M10 2.5L16.5 5V9Q16.5 14 10 17.5Q3.5 14 3.5 9V5ZM7 11L9.5 8.5L11 10L13.5 7.5"],
      ["sales-personal-plan", "Личный план продаж", "M3 4H11V16H3ZM5.5 7H8.5M5.5 10H8.5M5.5 13H8M15 5V14M12.5 10.5L15 8L17.5 10.5"],
      ["sales-target-hit", "План выполнен", "M9 4A6 6 0 1 0 15 10M9 7A3 3 0 1 0 12 10M9 10L16 3M13 3H16V6M13 15L15 17L18 14"],
      ["sales-branch-score", "Результат отделения", "M2.5 16H9M3.5 16V8H8V16M4.5 10H7M4.5 12.5H7M11 11L13.5 8.5L15 10L17.5 6M14 6H17.5V9.5"],
      ["sales-hero-duo", "Дуэт героев", "M3 6L7 4L10 6V10L7 13L3 10ZM10 8L13 6L17 8V12L13 15L10 12M5 8H8M12 10H15M6 15L8 17M13 15L15 17"],
      ["sales-client-win", "Новый клиент", "M8 3.5A2.5 2.5 0 1 0 8 8.5A2.5 2.5 0 0 0 8 3.5ZM2.5 16V14Q8 9 12 13M14.5 9.5V15.5M11.5 12.5H17.5"],
      ["sales-conversation", "Диалог с клиентом", "M2.5 4H13V10.5H7L4 13V10.5H2.5ZM9.5 12H15.5M11 14H17.5V7H15M5 7H10.5"],
      ["sales-deal", "Закрытая сделка", "M3 6L6 4L9 6L12 4L17 7L15 13L11 16L8 15L3 11ZM6 7L8 10L11 7L14 10M9 13L11 15M11 12L13 14"],
      ["sales-product-mix", "Набор продуктов", "M3 7L8 4L13 7V13L8 16L3 13ZM3 7L8 10L13 7M8 10V16M12 4L17 7V12L15 13"],
      ["sales-referral", "Рекомендация клиента", "M6 4A2 2 0 1 0 6 8A2 2 0 0 0 6 4ZM2.5 15V13Q6 10 9.5 13M10 7H17M14.5 4.5L17 7L14.5 9.5M13 13H17"],
      ["sales-growth-sprint", "Спринт продаж", "M2.5 14H6M3.5 10.5H7M2.5 7H5M7 15L10.5 11.5L13 13L17.5 6M14 6H17.5V9.5"],
      ["sales-review", "Разбор продаж", "M3 3.5H16.5V11M3 3.5V16.5H9M5.5 10.5L8 8L10 9.5L13 6.5M13.5 11A2.5 2.5 0 1 0 13.5 16A2.5 2.5 0 0 0 13.5 11ZM15.3 15.3L17.5 17.5"],
      ["sales-coach", "Наставник героя", "M6 4A2 2 0 1 0 6 8A2 2 0 0 0 6 4ZM2.5 16V14Q6 10 9 13M10 4H17.5V10.5H15L12 13V10.5H10ZM12 7H15.5"],
      ["sales-hero-emblem", "Эмблема героя продаж", "M10 2.5L17.5 7L15 15L10 17.5L5 15L2.5 7ZM10 5.5L11.4 8.5L14.5 9L12.3 11.2L12.8 14.3L10 12.8L7.2 14.3L7.7 11.2L5.5 9L8.6 8.5Z"],
    ]],
    ["Игры и достижения", [
      ["game-controller", "Геймпад", "M6 6H14Q16 6 17 9L18 13Q18 15 16 15L13 12H7L4 15Q2 15 2 13L3 9Q4 6 6 6ZM6 8V11M4.5 9.5H7.5M13 8.5H13.15M15 10.5H15.15"],
      ["game-dice", "Игральный кубик", "M4 4H16V16H4ZM7 7H7.15M10 10H10.15M13 13H13.15"],
      ["game-chess-knight", "Шахматный конь", "M5 16H15M6 14H14V10Q14 6 9 4L7 7L4 10L5 12L9 10L8 14M9 7H9.15M9 4L9.5 2.5L12 5.5"],
      ["game-treasure", "Сундук с наградой", "M3 9Q3 5 7 5H13Q17 5 17 9V16H3ZM3 10H17M8 9H12V13H8ZM6 6V9M14 6V9"],
      ["game-quest", "Задание в игре", "M4 4H15V16H4ZM7 8H12M7 11H10M13 12L15 14L18 10M7 2.5V5.5M12 2.5V5.5"],
      ["game-level-up", "Новый уровень", "M5 12L10 7L15 12M5 7L10 2L15 7M5 16H15M7 14H13"],
      ["game-energy", "Энергия игрока", "M4 5H15V15H4ZM15 8H17V12H15M10 6.5L7.5 10H10L8.8 13.5L12 9.5H9.5Z"],
      ["game-combo", "Серия действий", "M3 13L7 9L10 12L13 7L17 4M14 4H17V7M4 16H8M10 16H13M15 16H17"],
      ["game-skill-tree", "Дерево навыков", "M10 6V9M5 13V9H15V13M10 9V13M10 3L12 5L10 7L8 5ZM5 13L7 15L5 17L3 15ZM10 13L12 15L10 17L8 15ZM15 13L17 15L15 17L13 15Z"],
      ["game-season-pass", "Сезонный пропуск", "M3 6H17V14H3V11Q5 10 3 9ZM7 8V12M12 7.5L13 9L15 9.3L13.5 10.6L13.8 12.5L12 11.6L10.2 12.5L10.5 10.6L9 9.3L11 9Z"],
      ["game-arena", "Игровая арена", "M3 10Q10 4 17 10Q10 16 3 10ZM3 10V13Q10 19 17 13V10M7 10H13M10 8V12"],
      ["game-extra-life", "Дополнительная жизнь", "M10 15L4.5 10Q2 7 4.8 5Q7 3.5 10 6Q13 3.5 15.2 5Q18 7 15.5 10ZM9 9H11M10 8V10"],
      ["game-lantern", "Фонарь приключений", "M7 6H13L14 15H6ZM8 6V4Q10 2 12 4V6M5 16H15M10 8.5Q13 12 10 13Q7 12 10 8.5Z"],
      ["game-podium-stars", "Пьедестал со звёздами", "M3 17V12H7V17M7 17V9H13V17M13 17V13H17V17M3 17H17M10 2.5L11 4.5L13 5L11.5 6.5L11.8 8L10 7.2L8.2 8L8.5 6.5L7 5L9 4.5Z"],
      ["game-world-map", "Карта приключений", "M3 5L7 3L13 5L17 3V15L13 17L7 15L3 17ZM6 12L9 8L12 11L14.5 7M13 7H14.5V8.5"],
      ["game-achievement-scroll", "Свиток достижений", "M6 4H15Q17 4 17 6H15V15H5Q3 15 3 13H6ZM8 8L10 10L13 7M7 12H12"],
    ]],
    ["Сбер и банковские сервисы", [
      ["sber-id", "Вход через Сбер ID", "M3 4H17V16H3ZM3 7H17M7 9A1.5 1.5 0 1 0 7 12A1.5 1.5 0 0 0 7 9ZM5 14Q7 12 9 14M11 11L13 13L16 9"],
      ["sber-pay", "Оплата через СберPay", "M3 5H17V15H3ZM3 8H17M6 12H9M13 10Q15 12 13 14M15 9.5Q18 12 15 14.5"],
      ["sber-online", "СберБанк Онлайн", "M6 3H14V17H6ZM8 5H12M8 10L9.5 11.5L12.5 8.5M9 15H11"],
      ["sber-branch", "Отделение СберБанка", "M3 7L10 3L17 7ZM5 8V14M9 8V14M13 8V14M3 15H17M5 17H15M15 10H17V13H15Z"],
      ["sber-atm", "Банкомат", "M4 3.5H16V16.5H4ZM6.5 6H13.5V10H6.5ZM7 13H13M9 15H11"],
      ["sber-turn", "Очередь в отделении", "M3 4H17V8H3ZM5 6H5.1M8 6H11M6 11A1.5 1.5 0 1 0 6 14A1.5 1.5 0 0 0 6 11ZM14 11A1.5 1.5 0 1 0 14 14A1.5 1.5 0 0 0 14 11ZM3.5 17Q6 14 8.5 17M11.5 17Q14 14 16.5 17"],
      ["sber-loyalty", "Баллы СберСпасибо", "M10 3L12 7L16.5 7.5L13.2 10.5L14 15L10 12.8L6 15L6.8 10.5L3.5 7.5L8 7ZM4 14L6 17M16 14L14 17"],
      ["bank-mortgage", "Ипотека", "M3 10L10 4L17 10M5 9V16H15V9M8 16V12H12V16M12 5V3H15V7"],
      ["bank-deposit", "Вклад", "M4 9Q5 6 8 6H13L16 9V13L14 15H6L4 13ZM7 6L8 4L10 6M9 8H12M13.5 10H13.7M4 11H2.5M7 15V17M13 15V17"],
      ["bank-cashback", "Кешбэк", "M5 6H16V13H5ZM5 9H16M3 13Q3 17 7 17H12M9 14L12 17L9 19M8 11H10"],
      ["bank-qr", "Оплата по QR", "M3 3H8V8H3ZM12 3H17V8H12ZM3 12H8V17H3ZM12 12H14V14H12ZM16 12H17V17H14M12 16V17"],
      ["bank-wallet", "Кошелёк", "M3.5 6L12 3.5L13 6M3.5 6H16V16H3.5ZM16 9H12Q10.5 9 10.5 11Q10.5 13 12 13H16M13 11H13.15"],
      ["bank-ruble", "Рублёвый счёт", "M7 16V4H11Q14 4 14 7Q14 10 11 10H5M5 13H12"],
      ["bank-insurance", "Страхование", "M10 3L16 5.5V10Q16 14 10 17Q4 14 4 10V5.5ZM7 9.5H13M10 6.5V12.5"],
      ["bank-business", "Банк для бизнеса", "M3 7H17V16H3ZM7 7V4H13V7M3 10.5H17M9 10.5V12H11V10.5"],
      ["bank-currency", "Обмен валюты", "M4 7H15M12 4L15 7L12 10M16 13H5M8 10L5 13L8 16M5 4H7M13 16H15"],
    ]],
    ["Котики и маскоты", [
      ["cat-face", "Котик", "M4 9V4L8 7H12L16 4V9Q18 12 15.5 15Q10 18 4.5 15Q2 12 4 9ZM7 11H7.15M13 11H13.15M9 13L10 14L11 13M3 12L6 13M17 12L14 13"],
      ["cat-paw", "Кошачья лапка", "M7 15Q6 13 8 11Q10 9 12 11Q14 13 13 15Q12 17 10 16Q8 17 7 15ZM5 7A1 1.5 0 1 0 5 10A1 1.5 0 0 0 5 7ZM8 4A1 1.5 0 1 0 8 7A1 1.5 0 0 0 8 4ZM12 4A1 1.5 0 1 0 12 7A1 1.5 0 0 0 12 4ZM15 7A1 1.5 0 1 0 15 10A1 1.5 0 0 0 15 7Z"],
      ["cat-sleep", "Спящий котик", "M3.5 14Q3.5 10 8 9L10 6L12 9Q16 10 16 14ZM7 12Q8 13 9 12M11 12Q12 13 13 12M13 5H17L14 8H18M5 16H15"],
      ["cat-laptop", "Котик за ноутбуком", "M4 9V5L7 7H11L14 5V9M4 9H16L15 15H5ZM2.5 16.5H17.5M9 12H11"],
      ["cat-box", "Котик в коробке", "M3 10H17L15 16H5ZM5 9V5L8 7H12L15 5V9M8 9H8.1M12 9H12.1M8 13H12"],
      ["cat-hero", "Котик-супергерой", "M5 9V4L8 6.5H12L15 4V9Q15 13 10 13Q5 13 5 9ZM6 9L9 10M11 10L14 9M6 12L3 17L10 15L17 17L14 12"],
      ["cat-coffee", "Котик с кофе", "M4 7V3.5L7 5.5H11L14 3.5V7M4 7V11Q6 13.5 9 13.5M7 9H7.1M11 9H11.1M10 12H16V15L14 17H12L10 15ZM16 13H18V15H16"],
      ["cat-gift", "Котик с подарком", "M4 7V4L7 6H10L13 4V7Q13 11 8.5 11Q4 11 4 7ZM7 8H7.1M10 8H10.1M10 12H17V17H10ZM13.5 12V17M10 14H17"],
      ["cat-yarn", "Клубок пряжи", "M10 4A6 6 0 1 0 10 16A6 6 0 0 0 10 4ZM6 5.5L14 14.5M4.5 8L11 15.5M9 4.5L15.5 11.5M15 14Q18 14 17 17H19"],
      ["cat-fish", "Рыбка для котика", "M3 10Q7 5 12 8L16 5V15L12 12Q7 15 3 10ZM7 9.5H7.1M10 8.5V11.5"],
      ["mascot-fox", "Лисёнок", "M3 4L8 7H12L17 4L16 12L10 17L4 12ZM4 10L10 14L16 10M7 9H7.1M13 9H13.1M9 14H11"],
      ["mascot-bear", "Медвежонок", "M5 6A2 2 0 1 1 7 4.7Q10 3 13 4.7A2 2 0 1 1 15 6Q18 9 16 13Q10 19 4 13Q2 9 5 6ZM7 9H7.1M13 9H13.1M8 12Q10 10 12 12Q10 15 8 12Z"],
      ["mascot-owl", "Совёнок", "M4 4L7 6H13L16 4V12Q16 17 10 17Q4 17 4 12ZM7.5 8A1.5 1.5 0 1 0 7.5 11A1.5 1.5 0 0 0 7.5 8ZM12.5 8A1.5 1.5 0 1 0 12.5 11A1.5 1.5 0 0 0 12.5 8ZM9 12L10 13.5L11 12"],
      ["mascot-robot", "Робот-помощник", "M4 7H16V15H4ZM10 4V7M10 3H10.1M7 10H7.1M13 10H13.1M8 12.5H12M2 9V13M18 9V13"],
      ["mascot-hedgehog", "Ёжик", "M3 13L3.5 9L6 9L6 6L9 7L11 4L13 7L16 7L17 10L18.5 12L16 15H5ZM15 11H15.1M7 15V17M13 15V17"],
      ["mascot-duck", "Утёнок", "M3 12Q5 12 7 10A3 3 0 1 1 13 9L17 10L13 11Q13 16 8 16Q4 16 3 12ZM11 8H11.1M5 17H14"],
    ]],
  ];
  PROCESS_ICONS.concat(WORKFLOW_ICONS, THEME_ICONS).forEach(function (group) {
    var names = group[1].map(function (icon) {
      var name = icon[0];
      ICON_LABELS[name] = icon[1];
      ICONS[name] = '<path d="' + icon[2] + '"/>';
      return name;
    });
    var existing = ICON_GROUPS.find(function (item) { return item[0] === group[0]; });
    if (existing) Array.prototype.push.apply(existing[1], names);
    else ICON_GROUPS.push([group[0], names]);
  });

  // «Часто используемые» (#26): иконки, назначенные ссылкам и разделам, по убыванию числа применений (без лимита).
  // Служебные тоже попадают, если уже выбраны. -> [[name, count]]
  function iconUsage(data) {
    var n = {}, order = Object.keys(ICONS);
    (data.sections || []).concat(data.links || []).forEach(function (x) {
      if (x && x.icon && Object.prototype.hasOwnProperty.call(ICONS, x.icon)) n[x.icon] = (n[x.icon] || 0) + 1;
    });
    return Object.keys(n).map(function (k) { return [k, n[k]]; })
      .sort(function (a, b) { return b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]); });
  }
  RP.core.iconUsage = iconUsage; RP.core.ICON_GROUPS = ICON_GROUPS; RP.core.ICON_UI = ICON_UI;

  // ---------- Иконки: SVG-спрайт (сетка 20×20, контур 1.6, currentColor) ----------
  RP.icons = {
    names: function () { return Object.keys(ICONS); },
    groups: function () { return ICON_GROUPS; },
    label: function (n) { return ICON_LABELS[n] || n; },
    usage: iconUsage,
    has: function (n) { return Object.prototype.hasOwnProperty.call(ICONS, n); },
    svg: function (name, cls) {
      return '<svg class="' + (cls || "ui-i") + '" viewBox="0 0 20 20" stroke-width="1.6" aria-hidden="true" focusable="false"><use href="#rp-i-' + name + '"/></svg>';
    },
    sprite: function () {
      return '<svg xmlns="http://www.w3.org/2000/svg" id="rp-icons" aria-hidden="true" style="position:absolute;width:0;height:0;overflow:hidden">' +
        Object.keys(ICONS).map(function (k) {
          return '<symbol id="rp-i-' + k + '" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">' + ICONS[k] + "</symbol>";
        }).join("") + "</svg>";
    },
    inject: function () {
      if (document.getElementById("rp-icons")) return;
      document.body.insertAdjacentHTML("afterbegin", RP.icons.sprite());
    }
  };

  // ---------- Хранилище: localStorage может быть недоступен — каждое обращение в try/catch ----------
  var catalogParameters = new URLSearchParams(location.search);
  var demoCatalog = catalogParameters.get("demo") === "1" || catalogParameters.get("mode") === "demo" || /^#demo(?:-|$)/.test(location.hash);
  var catalogServer = !demoCatalog && window.NavigatorStore?.active ? window.NavigatorStore : null;
  var demoPreferences = Object.create(null);
  RP.store = {
    get: function (key, def) {
      if (window.ReliefDisplaySettings?.handles(key)) return window.ReliefDisplaySettings.get(key, def);
      if (catalogServer) {
        var preferences = catalogServer.get('preferences') || {};
        return Object.hasOwn(preferences, key) ? preferences[key] : def;
      }
      var v;
      try { v = demoCatalog ? demoPreferences[key] : window.localStorage.getItem("workspace-v1.catalog." + key); } catch (e) { return def; }
      if (v == null) return def;
      try { return JSON.parse(v); } catch (e) { return v; }
    },
    set: function (key, val) {
      if (window.ReliefDisplaySettings?.handles(key)) return window.ReliefDisplaySettings.set(key, val);
      try {
        if (demoCatalog) demoPreferences[key] = JSON.stringify(val);
        else if (catalogServer) return catalogServer.save('preferences', {...catalogServer.get('preferences'), [key]:val});
        else window.localStorage.setItem("workspace-v1.catalog." + key, JSON.stringify(val));
        return true;
      } catch (e) { return false; }
    }
  };

  // The old sources are read only if the independent server record is absent.
  // An empty server record is intentional (e.g. after reset), not a migration trigger.
  var clicksDataset = "link-clicks";
  function readClicks() {
    if (!catalogServer) return cleanClicks(RP.store.get("rp_clicks", {}));
    var counts = catalogServer.get(clicksDataset);
    if (counts !== undefined) return counts;
    var previous = catalogServer.get("preferences")?.rp_clicks;
    if (previous == null) try {
      previous = JSON.parse(window.localStorage.getItem("workspace-v1.catalog.rp_clicks"));
    } catch (_) {}
    counts = cleanClicks(previous);
    if (previous && typeof previous === "object" && !Array.isArray(previous)) catalogServer.save(clicksDataset, counts);
    return counts;
  }
  function cleanClicks(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter(function (entry) {
      return Number.isSafeInteger(entry[1]) && entry[1] >= 0;
    }));
  }
  function writeClicks(counts) {
    return catalogServer ? catalogServer.save(clicksDataset, counts) : RP.store.set("rp_clicks", counts);
  }

  // ---------- Проверка доступности (из mockups/_shared/probe.js) ----------
  // fetch(url, {mode:"no-cors"}): любой ответ = хост доступен; сетевая ошибка / таймаут = недоступен. Работает из file://.
  //   RP.probe.run(links, { onStart(id), onResult(id, res), onProgress(done, total), onDone(summary) })
  //     res = { st: "up" | "down", ms, at: Date, err?: "timeout" | "network" }
  //   RP.probe.every(ms, fn) — повтор по интервалу (по умолчанию 2 мин), возвращает функцию остановки.
  (function () {
    var TIMEOUT = 6000;   // мс на один хост
    var PARALLEL = 6;     // не больше N запросов одновременно
    var running = null;

    function now() { return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }

    function probeOne(url) {
      var t0 = now();
      var ctrl = typeof AbortController === "function" ? new AbortController() : null;
      var timer;
      var timeout = new Promise(function (resolve) {
        timer = setTimeout(function () { if (ctrl) ctrl.abort(); resolve({ st: "down", err: "timeout" }); }, TIMEOUT);
      });
      // кэш-бастер, чтобы браузер не отвечал из кэша
      var u = url + (url.indexOf("?") < 0 ? "?" : "&") + "_rp=" + Date.now();
      var req = fetch(u, { mode: "no-cors", cache: "no-store", credentials: "omit", redirect: "follow", signal: ctrl ? ctrl.signal : undefined })
        .then(function () { return { st: "up" }; }, function () { return { st: "down", err: "network" }; });
      return Promise.race([req, timeout]).then(function (r) {
        clearTimeout(timer);
        r.ms = Math.round(now() - t0);
        r.at = new Date();
        return r;
      });
    }

    // Обработчик не должен обрывать цепочку проверки: исключение — в консоль, проверка идёт дальше
    function safe(f, a, b) {
      if (!f) return;
      try { f(a, b); } catch (e) { try { console.error(e); } catch (x) {} }
    }
    function run(links, h) {
      h = h || {};
      var list = (links || []).filter(function (l) { return l && l.url && /^https?:/i.test(l.url); });
      var token = {};
      running = token;
      var i = 0, done = 0, up = 0, total = list.length;
      list.forEach(function (l) { safe(h.onStart, l.id); });
      safe(h.onProgress, 0, total);
      return new Promise(function (resolve) {
        if (!total) { finish(); return; }
        function next() {
          if (running !== token) return;           // запущена новая проверка — эта больше не пишет
          if (i >= total) return;
          var l = list[i++];
          probeOne(l.url).then(function (res) {
            if (running !== token) return;
            done++; if (res.st === "up") up++;
            safe(h.onResult, l.id, res);
            safe(h.onProgress, done, total);
            if (done === total) finish(); else next();
          });
        }
        function finish() {
          var sum = { total: total, up: up, down: total - up, at: new Date() };
          safe(h.onDone, sum);
          resolve(sum);
        }
        for (var k = 0; k < Math.min(PARALLEL, total); k++) next();
      });
    }

    function every(ms, fn) {
      var id = setInterval(fn, ms || 120000);
      return function () { clearInterval(id); };
    }

    RP.probe = { run: run, every: every, probeOne: probeOne, TIMEOUT: TIMEOUT, PARALLEL: PARALLEL, INTERVAL: 120000 };
  })();

  // ---------- Статусы ссылок: id → { st: "wait"|"up"|"down", ms?, at?, err? } ----------
  var STATUS = {};
  RP.status = {
    get: function (id) {
      if (STATUS[id]) return STATUS[id];
      var ui = RP.ui && RP.ui.st && RP.ui.st[id];   // local / skip — не проверяются
      return { st: ui || "wait" };
    },
    set: function (id, res) { STATUS[id] = res; return res; }
  };

  if (typeof document === "undefined") return;

  // ---------- UI ----------
  var I = RP.icons.svg;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var ENV_LBL = { PROM: "PROM", PSI: "ПСИ", IFT: "ИФТ" }, SEG_LBL = { ALPHA: "Alpha", SIGMA: "Sigma" };
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform);

  // Для показа: дефис внутри слова — неразрывный (U+2011), чтобы «data-load» не переносился по дефису; длина строки та же
  function nbh(t) { return String(t).replace(/([0-9A-Za-zА-Яа-яЁё])-(?=[0-9A-Za-zА-Яа-яЁё])/g, "$1\u2011"); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  // Состояние страницы; later-задачи читают и дополняют его
  var S = RP.ui = {
    data: null, byId: {}, secById: {},
    st: {},                // id → wait | up | down | local | skip
    lineEl: {}, secEl: {}, meetEl: {}, secN: {},
    off: null,             // id разделов, скрытых в указателе (rp_groups)
    cols: 4, laidOut: false,
    slots: 0, pick: null, hide: null, clicks: null,   // избранное: мест, выбор pickFavorites, скрытые в разделах id, клики при открытии
    ENV: ENV_LBL, SEG: SEG_LBL, esc: esc, $: $, $$: $$
  };

  function iconOf(l) { return RP.icons.has(l.icon) ? l.icon : (S.secById[l.section] && RP.icons.has(S.secById[l.section].icon) ? S.secById[l.section].icon : "link"); }
  function tagsHtml(l) {
    return '<span class="tags">' + (l.env ? '<span class="tag e-' + l.env + '">' + ENV_LBL[l.env] + "</span>" : "") +
      (l.seg ? '<span class="tag s-' + l.seg + '">' + l.seg + "</span>" : "") + "</span>";
  }
  function ariaOf(l) {
    return l.title + (l.env ? ", стенд " + ENV_LBL[l.env] : "") + (l.seg ? ", сегмент " + SEG_LBL[l.seg] : "") +
      (l.copy ? ", при открытии копируется код" : "") + (l.tool ? ", инструмент" : "");
  }
  // Начальный статус: url-ссылки ждут проверки; инструменты локальные; check:false не проверяются
  function initialSt(l) { return l.tool ? "local" : l.check === false ? "skip" : "wait"; }
  // Число использований (#21): еле заметная цифра; ни разу не открывали — ничего
  function ucHtml(id) {
    var n = +(S.uses && S.uses[id]) || 0;
    return n ? '<span class="uc" title="Открывали: ' + n + '" aria-hidden="true">' + n + "</span>" : "";
  }
  S.iconOf = iconOf; S.tagsHtml = tagsHtml; S.ariaOf = ariaOf; S.ucHtml = ucHtml;

  // Элемент-ссылка: настоящий <a> для url, кнопка для инструмента
  function linkEl(l, cls) {
    var el = document.createElement(l.tool ? "button" : "a");
    if (l.tool) { el.type = "button"; el.dataset.tool = l.tool; } else { el.href = l.url; el.target = "_blank"; el.rel = "noopener"; }
    el.className = cls; el.dataset.linkId = l.id; el.dataset.st = S.st[l.id];
    return el;
  }

  // ---------- Отрисовка ----------
  // Строки указателя: показанные закреплённые (favHide !== false) и встречи (meetHide !== false) строятся, но скрыты (.away),
  // пока нет поискового запроса — поиск, ↑↓ и Enter находят и их. Раздел без видимых строк не показывается (.void).
  function buildIndex() {
    S.lineEl = {}; S.secEl = {}; S.secN = {};
    var hide = S.hide || new Set();
    S.data.sections.forEach(function (s) {
      var sec = document.createElement("section");
      sec.className = "sec"; sec.id = "sec-" + s.id; sec.dataset.sectionId = s.id; sec.setAttribute("aria-labelledby", "h-" + s.id);
      if (S.off.indexOf(s.id) >= 0) sec.classList.add("off");
      sec.innerHTML = '<h2 class="sh" id="h-' + s.id + '">' + I(RP.icons.has(s.icon) ? s.icon : "link") + "<span>" + esc(s.name) + "</span><em></em></h2>";
      var n = 0;
      S.data.links.forEach(function (l) {
        if (l.section !== s.id) return;
        var el = linkEl(l, "ln");
        el.id = "ln-" + l.id; el.setAttribute("aria-label", ariaOf(l));
        // Доступность в разделах — цветом иконки и рамкой (#15); у инструментов кружок остаётся
        el.innerHTML = I(iconOf(l)) + '<span class="tt">' + esc(nbh(l.title)) + "</span>" + (l.copy ? I("copy", "ui-i cp") : "") +
          '<span class="ld"></span>' + tagsHtml(l) + ucHtml(l.id) + (l.tool ? '<span class="dot"></span>' : "");
        if (hide.has(l.id)) { el.classList.add("away"); el.hidden = true; } else n++;
        S.lineEl[l.id] = el; sec.appendChild(el);
      });
      sec.classList.toggle("void", !n && !!sec.querySelector(".ln"));
      $("em", sec).textContent = n;
      S.secN[s.id] = n; S.secEl[s.id] = sec;
    });
  }
  // Встречи Jazz (meet:true) — полосой под избранным, порядок = порядок в данных
  function buildMeets() {
    var box = $("#meets"); box.innerHTML = ""; S.meetEl = {};
    S.data.links.forEach(function (l) {
      if (!l.meet) return;
      var a = linkEl(l, "mt");
      a.setAttribute("aria-label", "Встреча: " + ariaOf(l));
      a.innerHTML = I("video") + '<span class="tt">' + esc(nbh(l.title)) + "</span>" + ucHtml(l.id);
      S.meetEl[l.id] = a; box.appendChild(a);
    });
    box.parentNode.hidden = !box.children.length;
  }
  // Избранное: закреплённые + автодобор (клики берутся один раз при открытии — иконки не прыгают).
  // Все кандидаты недоступны — вместо плиток уведомление.
  function buildDock() {
    var dock = $("#dock"); dock.innerHTML = "";
    S.pick.shown.forEach(function (id) {
      var l = S.byId[id], a = linkEl(l, "app");
      a.setAttribute("aria-label", ariaOf(l));
      a.innerHTML = '<span class="sq">' + I(iconOf(l)) + ucHtml(l.id) + (l.copy ? '<span class="cp">' + I("copy") + "</span>" : "") +
        '</span><span class="lb">' + esc(nbh(l.title)) + "</span>" + tagsHtml(l);
      dock.appendChild(a);
    });
    if (!dock.children.length && S.pick.dropped.length)
      dock.innerHTML = '<p class="fav-none" role="status">' + I("alert") + "Ни одна карточка не доступна</p>";
    $(".favs").hidden = !dock.children.length;
  }
  // Мест в избранном: сколько плиток помещается в одну строку (не меньше 4)
  function favSlots() {
    var favs = $(".favs"), was = favs.hidden;
    favs.hidden = false;
    var probe = $(".app", $("#dock")), tmp = null;
    if (!probe) { tmp = probe = document.createElement("span"); probe.className = "app"; $("#dock").appendChild(probe); }
    var tile = probe.offsetWidth || 92, gap = parseFloat(getComputedStyle($("#dock")).columnGap) || 6;
    if (tmp) tmp.remove();
    var cs = getComputedStyle(favs), avail;
    if (window.innerWidth < 767) avail = favs.clientWidth - 32;
    else avail = favs.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - $("#favCap").offsetWidth - (parseFloat(cs.columnGap) || 14);
    favs.hidden = was;
    return Math.max(4, Math.floor((avail + gap) / (tile + gap)));
  }
  // Пересчёт избранного и скрытых строк при смене числа мест (или после правки данных); true — указатель перестроен
  // S.avail — статусы на момент последней завершённой проверки (до неё пусто: в избранном все кандидаты)
  function pickFav(n) {
    var D = S.data, auto = !(D.settings && D.settings.favAuto === false);
    return RP.core.pickFavorites(D.links, D.favorites, S.clicks, n, auto, S.avail);
  }
  function syncFav() {
    var n = favSlots();
    if (n === S.slots && S.pick) return false;
    S.slots = n;
    S.pick = pickFav(n);
    S.hide = RP.core.hiddenInIndex(S.data, S.pick.shown);
    buildDock(); buildIndex(); buildGroups(); paintGroups();
    var gq = $("#gq"); if (gq && gq.value) gq.dispatchEvent(new Event("input"));
    if (S.onFav) S.onFav();
    return true;
  }
  function buildGroups() {
    $("#gpList").innerHTML = S.data.sections.map(function (s) {
      var n = S.secN[s.id] || 0;
      return '<li class="gr' + (n ? "" : " zero") + '" data-sec="' + esc(s.id) + '"><button class="gr-go" type="button" data-name="' + esc(s.name) + '" aria-label="' + esc(s.name) + ", ссылок: " + n + '">' +
        '<span class="ic">' + I(RP.icons.has(s.icon) ? s.icon : "link") + "<b>" + n + '</b></span><span class="nm">' + esc(s.name) + '</span><span class="c">' + n + "</span></button>" +
        '<button class="gr-eye" type="button" aria-pressed="true" aria-label="Скрыть группу «' + esc(s.name) + '» в списке" title="Скрыть из списка">' + I("eye") + "</button></li>";
    }).join("") + '<li class="gp-none" id="gpNone" hidden>Нет групп с таким названием</li>';
  }
  function buildChips(box, opts) {
    $$(".chip", box).forEach(function (c) { c.remove(); });
    opts.forEach(function (o, i) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "chip"; b.dataset.val = o[0]; b.setAttribute("aria-pressed", i === 0 ? "true" : "false");
      b.innerHTML = (o[2] ? '<i style="--c:var(' + o[2] + ')"></i>' : "") + o[1];
      box.appendChild(b);
    });
  }
  // Сводка доступности в шапке
  function renderSum() {
    var c = { up: 0, down: 0, wait: 0 };
    S.data.links.forEach(function (l) { if (c[S.st[l.id]] != null) c[S.st[l.id]]++; });
    $("#sum").innerHTML =
      '<span title="Доступны"><i class="dot ok"></i>' + c.up + '<span class="lbl">&nbsp;доступны</span></span>' +
      '<span title="Недоступны"><i class="dot down"></i>' + c.down + '<span class="lbl">&nbsp;недоступны</span></span>' +
      (c.wait ? '<span title="Проверяются"><i class="dot wait"></i>' + c.wait + "</span>" : "");
  }
  S.renderSum = renderSum;

  var defaultVisibleSections = new Set(["comms", "heroes", "kap", "sup", "access", "itsm"]);
  // Полная перерисовка из данных (повторно — после правок в админке)
  function render(data) {
    var D = S.data = data || S.data;
    S.byId = {}; S.secById = {};
    D.sections.forEach(function (s) { S.secById[s.id] = s; });
    if (!S.off) {
      var savedGroups = RP.store.get("rp_groups", null);
      S.off = Array.isArray(savedGroups) ? savedGroups : D.sections.filter(function (s) {
        return !defaultVisibleSections.has(s.id);
      }).map(function (s) { return s.id; });
    }
    S.off = S.off.filter(function (id, i, a) { return S.secById[id] && a.indexOf(id) === i; });
    D.links.forEach(function (l) { S.byId[l.id] = l; if (!S.st[l.id] || S.st[l.id] === "local" || S.st[l.id] === "skip") S.st[l.id] = initialSt(l); });
    $("#subt").textContent = D.links.length + " рабочих ссылок · " + D.sections.length + " разделов";
    $("#cnt").textContent = D.links.length + " ссылок";
    if (!S.clicks) S.clicks = readClicks();
    if (!S.uses) S.uses = Object.assign({}, S.clicks);   // счётчики на экране растут сразу, порядок избранного — нет
    S.pick = null;
    buildMeets(); renderSum();
    layout();
  }
  S.render = render;

  // ---------- Панель групп: развёрнута / узкая / скрыта; <767px — шторка ----------
  var RAILS = ["open", "compact", "hidden"];
  var RAIL_NAME = { open: "развёрнута", compact: "узкая", hidden: "скрыта" }, RAIL_NEXT = { open: "compact", compact: "hidden", hidden: "open" };
  var RAIL_TO = { open: "развёрнутой", compact: "узкой", hidden: "скрытой" };
  // Ручной выбор живёт до перезагрузки: при каждой загрузке панель узкая (#16), сохранённый rp_rail не читается
  var railMem = null;
  function railMode() {
    if (window.innerWidth < 767) return "drawer";
    return RAILS.indexOf(railMem) >= 0 ? railMem : "compact";
  }
  function applyRail() {
    var m = railMode(), gp = $("#gp"), btn = $("#gpBtn");
    if (m !== "drawer" && layer === gp) closeLayer();
    gp.classList.remove("m-open", "m-compact", "m-hidden", "m-drawer", "peek"); gp.classList.add("m-" + m);
    document.body.style.setProperty("--pw", m === "open" ? "248px" : m === "compact" ? "60px" : "0px");
    btn.dataset.m = m;
    if (m === "drawer") {
      btn.setAttribute("aria-label", "Группы ссылок"); btn.title = "Группы ссылок";
      btn.setAttribute("aria-expanded", layer === gp ? "true" : "false");
      gp.setAttribute("role", "dialog"); gp.setAttribute("aria-modal", "true"); gp.setAttribute("aria-labelledby", "gpTtl");
    } else {
      var lbl = "Панель групп: " + RAIL_NAME[m] + ". Нажмите — сделать " + RAIL_TO[RAIL_NEXT[m]];
      btn.setAttribute("aria-label", lbl); btn.title = lbl; btn.removeAttribute("aria-expanded");
      gp.removeAttribute("role"); gp.removeAttribute("aria-modal"); gp.removeAttribute("aria-labelledby");
    }
  }
  S.railMode = railMode; S.applyRail = applyRail;
  S.setRail = function (m) { railMem = m; layout(); };   // как ручное переключение кнопкой (до перезагрузки)

  // ---------- Раскладка «в один экран»: колонки по числу строк, плотность ступенями ----------
  // Разбиение разделов по колонкам: подряд (RP.core.balanceColumns) или «жадно» по весу — где самая длинная колонка короче
  function groupsFor(w, k) {
    k = Math.min(k, w.length);
    var seq = RP.core.balanceColumns(w, k).filter(function (g) { return g.length; });
    var load = [], bins = [];
    for (var j = 0; j < k; j++) { load.push(0); bins.push([]); }
    w.map(function (x, i) { return i; }).sort(function (a, b) { return w[b] - w[a] || a - b; }).forEach(function (i) {
      var m = load.indexOf(Math.min.apply(null, load)); load[m] += w[i]; bins[m].push(i);
    });
    bins.forEach(function (b) { b.sort(function (a, c) { return a - c; }); });
    bins.sort(function (a, b) { return a[0] - b[0]; });
    function max(gs) { return Math.max.apply(null, gs.map(function (g) { return g.reduce(function (t, i) { return t + w[i]; }, 0); })); }
    return max(bins) < max(seq) - 0.5 ? bins : seq;
  }
  function placeColumns(cols) {
    var idx = $("#idx"), secs = S.data.sections.map(function (s) { return S.secEl[s.id]; })
      .filter(function (e) { return e && !e.hidden && !e.classList.contains("off"); });
    idx.innerHTML = ""; idx.style.setProperty("--cols", cols);
    var F = S.filter;
    // Только если «глазом» скрыты все группы; иначе пустой результат — ветка «Ничего не нашлось»
    if (!secs.length && S.off.length && S.data.sections.every(function (s) { return S.off.indexOf(s.id) >= 0; })) {
      var z = document.createElement("div");
      z.className = "empty"; z.setAttribute("role", "status");
      z.innerHTML = "<b>Все группы скрыты</b>Включите нужные группы в панели слева или верните все сразу." +
        '<br><button class="btn" type="button" id="reset">Показать все группы</button>';
      idx.appendChild(z); $("#reset").addEventListener("click", function () { setOff([]); }); return;
    }
    if (!secs.length && F && (F.q.trim() || F.env.length || F.seg.length)) {
      // Поиск/фильтры ничего не оставили
      var e = document.createElement("div"), q = F.q.trim(), fl = F.env.length || F.seg.length;
      e.className = "empty"; e.setAttribute("role", "status");
      e.innerHTML = "<b>Ничего не нашлось</b>Нет ссылок" + (q ? " по запросу «" + esc(q) + "»" : "") + (fl ? " с выбранными фильтрами" : "") +
        '.<br><button class="btn" type="button" id="reset">Сбросить поиск и фильтры</button>';
      idx.appendChild(e); $("#reset").addEventListener("click", function () { S.resetAll(); }); return;
    }
    if (!secs.length) return;
    // Вес раздела — реальная высота при ширине колонки (названия переносятся на 2 строки), в строках
    var probe = document.createElement("div"); probe.className = "col"; idx.appendChild(probe);
    secs.forEach(function (s) { probe.appendChild(s); });
    var rh = parseFloat(getComputedStyle(document.body).getPropertyValue("--rh")) || 30;
    var w = secs.map(function (s) { return s.offsetHeight / rh + 0.45; });
    probe.remove();
    groupsFor(w, cols).forEach(function (g) {
      var c = document.createElement("div"); c.className = "col";
      g.forEach(function (i) { c.appendChild(secs[i]); });
      idx.appendChild(c);
    });
  }
  // Ступени плотности: кегль строки → допустимые высоты строки; сначала кегль ≥ 14px, затем запасные
  var STEPS = [[15, [30, 29, 28]], [14.5, [28, 27]], [14, [27, 26, 25, 24]], [13.5, [24, 23]], [13, [23, 22, 21]]];
  function setDen(s) { document.body.style.setProperty("--fs-row", s[0] + "px"); document.body.style.setProperty("--rh", s[1] + "px"); }
  function fit() {
    var b = document.body, idx = $("#idx");
    if (window.innerWidth < 1024 || window.innerHeight < 560) {
      b.classList.remove("fit", "compact"); b.style.removeProperty("--rh"); b.style.removeProperty("--fs-row");
      placeColumns(S.cols = idx.clientWidth >= 700 ? 2 : 1); b.dataset.den = "scroll"; return;
    }
    b.classList.add("fit");
    var gap = parseFloat(getComputedStyle(idx).columnGap) || 36;
    var inner = idx.clientWidth - 2 * parseFloat(getComputedStyle(idx).paddingLeft);
    var maxCols = Math.max(2, Math.min(6, Math.floor((inner + gap) / (250 + gap))));
    var minCols = Math.min(3, maxCols);
    var tiers = [STEPS.filter(function (s) { return s[0] >= 14; }), STEPS.filter(function (s) { return s[0] < 14; })];
    // Порядок: крупный кегль → меньше колонок (шире названия) → выше строка; плотная шапка — только если иначе не влезает
    for (var t = 0; t < tiers.length; t++) for (var h = 0; h < 2; h++) {
      b.classList.toggle("compact", h === 1);
      for (var f = 0; f < tiers[t].length; f++) for (var c = minCols; c <= maxCols; c++) for (var r = 0; r < tiers[t][f][1].length; r++) {
        var s = [tiers[t][f][0], tiers[t][f][1][r]];
        setDen(s); placeColumns(S.cols = c);
        if (idx.scrollHeight <= idx.clientHeight + 1) { b.dataset.den = s.join("/") + " · " + c + " кол." + (h ? " · плотная шапка" : ""); return; }
      }
    }
    // Не влезло даже в самой плотной ступени — обычная прокрутка
    b.classList.remove("fit", "compact"); setDen([14, 26]); placeColumns(S.cols = maxCols); b.dataset.den = "scroll";
  }
  // Плотность подбирается по полному списку: поиск и фильтры не меняют шаг строк
  // Скрытые в разделах (.away) строки в подборе не участвуют; поиск/фильтры затем восстанавливает apply()
  function layout() {
    if (!S.data) return;
    applyRail();
    syncFav();
    $$(".ln[hidden], .sec[hidden]").forEach(function (e) { e.hidden = false; });
    $$(".ln.away, .sec.void").forEach(function (e) { e.hidden = true; });
    fit();
    S.laidOut = true;
    if (S.apply) S.apply(); else placeColumns(S.cols);
  }
  S.layout = layout; S.placeColumns = placeColumns; S.syncFav = syncFav;

  // ---------- Проверка доступности: запуск, прогресс, отражение статусов ----------
  var checking = false;
  function paintSt(id, st) {
    $$('[data-link-id="' + id + '"]').forEach(function (e) { e.dataset.st = st; });
  }
  function checkable(l) { return !l.tool && l.check !== false && !!l.url; }
  // opts.background — фоновая (по таймеру): без прогресса на кнопке; во время проверки повторный запуск игнорируется
  function check(opts) {
    if (checking || !S.data) return null;
    var bg = !!(opts && opts.background), btn = $("#refresh");
    checking = true;
    if (!bg) { btn.classList.add("busy"); btn.setAttribute("aria-busy", "true"); btn.style.setProperty("--p", 0); }
    // Известные статусы не сбрасываем в «проверяется»: ссылки без результата и так в wait
    return RP.probe.run(S.data.links.filter(checkable), {
      onResult: function (id, res) { RP.status.set(id, res); S.st[id] = res.st; paintSt(id, res.st); renderSum(); },
      onProgress: function (done, total) { if (!bg) btn.style.setProperty("--p", total ? done / total : 1); }
    }).then(fin, fin);
    function fin() {
      checking = false; btn.classList.remove("busy"); btn.removeAttribute("aria-busy"); btn.style.removeProperty("--p");
      try { renderSum(); refav(); } catch (e) { try { console.error(e); } catch (x) {} }
    }
  }
  S.check = check;
  // Избранное по итогам проверки (#20): недоступные уходят в разделы, снова доступные возвращаются.
  // Перестраиваем, только если состав изменился — фоновая проверка раз в 2 мин не трогает страницу зря.
  function refav() {
    S.avail = {};
    S.data.links.forEach(function (l) { if (S.st[l.id] === "down") S.avail[l.id] = "down"; });
    if (!S.pick) return;
    var p = pickFav(S.slots), key = function (k) { return k.shown.join() + (k.shown.length || !k.dropped.length ? "" : "|none"); };
    if (key(p) === key(S.pick)) return;
    S.pick = null; layout();
  }
  S.refav = refav;

  // ---------- Тосты ----------
  RP.toast = function (text, icon) {
    var box = $("#toasts"), t = document.createElement("div");
    t.className = "toast"; t.innerHTML = I(icon || "copy") + "<span></span>";
    $("span", t).textContent = text;
    box.appendChild(t);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(function () { t.remove(); }, 2600);
    return t;
  };

  // ---------- Буфер обмена ----------
  // Синхронный запасной путь: скрытый textarea + execCommand('copy') (работает в обработчике клика, в т.ч. с file://)
  // quietFocus — служебный перенос фокуса (textarea и обратно): подсказку по focusin не показываем
  var quietFocus = false;
  function copyLegacy(text) {
    var ta = document.createElement("textarea"), back = document.activeElement, ok = false;
    quietFocus = true;
    ta.value = text; ta.setAttribute("readonly", ""); ta.setAttribute("aria-hidden", "true");
    ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none";
    document.body.appendChild(ta); ta.focus(); ta.select();
    try { ok = !!document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    if (back && back.focus && back !== document.body) try { back.focus({ preventScroll: true }); } catch (e) {}
    quietFocus = false;
    return ok;
  }
  // RP.copy(text, done?) -> boolean: false — копирование точно не удалось.
  // Сначала синхронно (execCommand в обработчике клика — до того, как window.open заберёт фокус),
  // при неудаче — navigator.clipboard.writeText (асинхронно). done(ok) сообщает итог.
  RP.copy = function (text, done) {
    text = String(text);
    done = done || function () {};
    if (copyLegacy(text)) { done(true); return true; }
    var cb = null;
    try { cb = navigator.clipboard && typeof navigator.clipboard.writeText === "function" ? navigator.clipboard : null; } catch (e) { cb = null; }
    if (cb) {
      try {
        cb.writeText(text).then(function () { done(true); }, function () { done(false); });
        return true;
      } catch (e) {}
    }
    done(false);
    return false;
  };

  // ---------- Клики по ссылкам ----------
  function bump(id) {
    var c = readClicks();
    var count = Math.min(Number.MAX_SAFE_INTEGER, (Object.hasOwn(c, id) ? c[id] : 0) + 1);
    if (!writeClicks({...c, [id]:count})) return;
    // Счётчик на экране — сразу (вставляется перед кружком/кнопкой или в конец)
    S.uses[id] = count;
    $$('[data-link-id="' + id + '"]').forEach(function (e) {
      var u = $(".uc", e);
      if (u) { u.textContent = S.uses[id]; u.title = "Открывали: " + S.uses[id]; return; }
      var sq = $(".sq", e), dot = sq ? null : $(":scope > .dot", e);
      if (dot) dot.insertAdjacentHTML("beforebegin", ucHtml(id)); else (sq || e).insertAdjacentHTML("beforeend", ucHtml(id));
    });
  }
  function copyUrl(l) {
    RP.copy(l.url, function (ok) { RP.toast(ok ? "Ссылка скопирована" : "Не удалось скопировать", ok ? "link" : "alert"); });
  }
  // Действие по ссылке: ev — событие клика/клавиши (Ctrl/⌘ — копировать URL вместо открытия)
  function activate(l, ev) {
    hideTip();
    if (l.tool) { bump(l.id); if (RP.tools && RP.tools.open) RP.tools.open(l); return; }
    if (ev && (ev.ctrlKey || ev.metaKey)) { copyUrl(l); return; }
    if (l.copy) RP.copy(l.copy, function (ok) { RP.toast(ok ? "Скопировано: " + l.copy : "Не удалось скопировать", ok ? "copy" : "alert"); });
    window.open(l.url, "_blank", "noopener");
    bump(l.id);
  }
  S.activate = activate;
  function linkOf(ev) {
    var el = ev.target && ev.target.closest && ev.target.closest("[data-link-id]");
    return el && S.byId[el.dataset.linkId] ? el : null;
  }
  var ctxAt = 0;
  function bindLinks() {
    document.addEventListener("click", function (ev) {
      var el = linkOf(ev);
      if (!el || ev.button !== 0) return;
      ev.preventDefault();
      // macOS: после contextmenu с Ctrl браузер может прислать и click — не дублируем
      if (ev.ctrlKey && Date.now() - ctxAt < 600) return;
      activate(S.byId[el.dataset.linkId], ev);
    });
    // macOS: Ctrl+клик левой кнопкой приходит как contextmenu
    document.addEventListener("contextmenu", function (ev) {
      var el = linkOf(ev);
      if (!el || !ev.ctrlKey || ev.button !== 0) return;
      ev.preventDefault(); ctxAt = Date.now();
      var l = S.byId[el.dataset.linkId];
      if (!l.tool) { hideTip(); copyUrl(l); }
    });
    // Средняя кнопка — поведение браузера по умолчанию; клик всё равно учитываем
    document.addEventListener("auxclick", function (ev) {
      var el = linkOf(ev);
      if (el && ev.button === 1 && !S.byId[el.dataset.linkId].tool) bump(el.dataset.linkId);
    });
  }

  // ---------- Подсказка при наведении ----------
  var tip = null, tipTimer = 0, tipFor = null, mx = 0, my = 0;
  function hhmm(d) { d = new Date(d); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
  function ctxOf(l) { return [l.env ? ENV_LBL[l.env] : "", l.seg ? SEG_LBL[l.seg] : ""].filter(Boolean).join(" · "); }
  function stText(s) {
    if (s.st === "up") return "Доступен" + (s.ms != null ? " · " + s.ms + " мс" : "") + (s.at ? " · " + hhmm(s.at) : "");
    if (s.st === "down") return "Недоступен" + (s.err === "timeout" ? " · таймаут" : s.err === "network" ? " · ошибка сети" : "") + (s.at ? " · " + hhmm(s.at) : "");
    if (s.st === "skip") return "Не проверяется";
    return "Проверяется…";
  }
  function tipHtml(l) {
    var ctx = ctxOf(l), sec = S.secById[l.section];
    var h = "<h3>" + esc(l.title) + "</h3>";
    if (l.tool) {
      h += '<div class="u">Встроенный инструмент панели</div><dl><dt>Раздел</dt><dd>' + esc(sec ? sec.name : "") + "</dd>" +
        (ctx ? "<dt>Контур</dt><dd>" + ctx + "</dd>" : "") + (l.note ? "<dt>Комментарий</dt><dd>" + esc(l.note) + "</dd>" : "") + "</dl>";
      return h + '<div class="hint">Клик — открыть форму</div>';
    }
    var u = RP.core.parseUrl(l.url), hash = l.url.indexOf("#") >= 0 ? l.url.slice(l.url.indexOf("#")) : "";
    h += '<div class="u">' + esc(l.url) + "</div><dl>";
    if (l.note) h += "<dt>Комментарий</dt><dd>" + esc(l.note) + "</dd>";
    if (u.host) {
      h += "<dt>Хост</dt><dd><code>" + esc(u.host + (u.port ? ":" + u.port : "")) + "</code></dd><dt>Путь</dt><dd><code>" + esc((u.path || "/") + hash) + "</code></dd>";
      if (u.params.length) h += "<dt>Параметры</dt><dd>" + u.params.map(function (p) { return "<code>" + esc(p[0]) + "=" + esc(p[1]) + "</code>"; }).join("<br>") + "</dd>";
    }
    if (ctx) h += "<dt>Контур</dt><dd>" + ctx + "</dd>";
    var s = RP.status.get(l.id);
    h += '<dt>Статус</dt><dd><span class="st" data-st="' + esc(s.st) + '"><i class="dot"></i>' + stText(s) + "</span></dd>";
    if (l.copy) h += "<dt>Код</dt><dd><code>" + esc(l.copy) + "</code> — копируется при открытии</dd>";
    return h + '</dl><div class="hint">Клик — открыть · ' + (isMac ? "⌘" : "Ctrl") + "+клик — копировать ссылку</div>";
  }
  function placeTip(x, y) {
    var r = tip.getBoundingClientRect(), W = window.innerWidth, H = window.innerHeight;
    var left = x + 16, top = y + 18;
    if (left + r.width > W - 8) left = Math.max(8, x - r.width - 12);
    if (top + r.height > H - 8) top = Math.max(8, y - r.height - 12);
    tip.style.transform = "translate(" + Math.round(left) + "px," + Math.round(top) + "px)";
  }
  function showTip(el, x, y) {
    tipFor = el; tip.innerHTML = tipHtml(S.byId[el.dataset.linkId]);
    tip.classList.add("on"); tip.setAttribute("aria-hidden", "false"); placeTip(x, y);
  }
  function hideTip() {
    clearTimeout(tipTimer); tipFor = null;
    if (tip) { tip.classList.remove("on"); tip.setAttribute("aria-hidden", "true"); }
  }
  S.hideTip = hideTip;
  function bindTip() {
    tip = $("#tip");
    document.addEventListener("pointerover", function (ev) {
      var el = linkOf(ev);
      if (el === tipFor) return;
      hideTip(); if (!el || ev.pointerType === "touch") return;
      tipTimer = setTimeout(function () { if (el.isConnected) showTip(el, mx, my); }, 180);
    });
    document.addEventListener("pointermove", function (ev) { mx = ev.clientX; my = ev.clientY; if (tipFor) placeTip(mx, my); });
    document.addEventListener("focusin", function (ev) {
      var el = linkOf(ev);
      if (!el) { if (tipFor) hideTip(); return; }
      // Только фокус с клавиатуры: не после клика мышью, возврата во вкладку или служебного переноса фокуса
      var kb = true; try { kb = el.matches(":focus-visible"); } catch (e) {}
      if (quietFocus || !kb) return;
      var r = el.getBoundingClientRect(); showTip(el, r.left + 24, r.bottom - 10);
    });
    window.addEventListener("scroll", hideTip, true);
  }

  // ---------- Поиск и фильтры (фильтры не запоминаются) ----------
  // env / seg — выбранные значения; [] — «Все»
  var F = S.filter = { env: [], seg: [], q: "" };
  function passes(l) {
    // Инструменты остаются при любом стенде/сегменте — их отбирает только поиск
    if (!RP.core.passFilter(l, F.env, F.seg)) return { hit: false, ranges: [] };
    var s = S.secById[l.section];
    return RP.core.match(l, s ? s.name : "", F.q);
  }
  function hl(text, ranges) {
    var out = "", pos = 0;
    ranges.forEach(function (r) { out += esc(text.slice(pos, r[0])) + "<mark>" + esc(text.slice(r[0], r[1])) + "</mark>"; pos = r[1]; });
    return out + esc(text.slice(pos));
  }
  function apply() {
    if (!S.data) return;
    var n = 0, total = S.data.links.length, on = !!(F.q.trim() || F.env.length || F.seg.length), qOn = !!F.q.trim();
    S.data.links.forEach(function (l) {
      var m = passes(l), ln = S.lineEl[l.id], mt = S.meetEl[l.id];
      if (m.hit) n++;
      // Закреплённая, скрытая из раздела, возвращается в раздел только на время поиска (Enter/↑↓ находят её)
      if (ln) { ln.hidden = !m.hit || (ln.classList.contains("away") && !qOn); $(".tt", ln).innerHTML = hl(nbh(l.title), m.hit ? m.ranges : []); }
      if (mt) { mt.classList.toggle("mute", !m.hit); $(".tt", mt).innerHTML = hl(nbh(l.title), m.hit ? m.ranges : []); }
    });
    S.data.sections.forEach(function (s) {
      var sec = S.secEl[s.id]; if (!sec) return;
      var v = $$(".ln:not([hidden])", sec).length;
      sec.hidden = !v; $("em", sec).textContent = v; S.secN[s.id] = v;
    });
    $$(".app", $("#dock")).forEach(function (a) { a.classList.toggle("mute", !passes(S.byId[a.dataset.linkId]).hit); });
    $("#cnt").textContent = on ? n + " из " + total : total + " ссылок";
    $("#omni").classList.toggle("has", !!F.q);
    // Поиск возвращает скрытые строки сверх подобранной плотности: указатель на время запроса прокручивается сам (страница — нет)
    document.body.classList.toggle("q", qOn);
    $("#q").setAttribute("aria-expanded", on ? "true" : "false");
    if (S.paintGroups) S.paintGroups();
    setActive(-1);
    if (S.laidOut) placeColumns(S.cols); else layout();
  }
  S.apply = apply;
  // Сброс поиска и фильтров: чипы «Все», пустое поле, фокус в поиск
  S.resetAll = function () {
    var q = $("#q");
    q.value = ""; F.q = ""; F.env = []; F.seg = [];
    paintChips(); apply(); q.focus();
  };
  // Отметки чипов по F: «Все» — при пустом выборе
  function paintChips() {
    $$(".filters .fg").forEach(function (g) {
      var sel = F[g.id === "fEnv" ? "env" : "seg"];
      $$(".chip", g).forEach(function (c) { c.setAttribute("aria-pressed", (c.dataset.val ? sel.indexOf(c.dataset.val) >= 0 : !sel.length) ? "true" : "false"); });
    });
  }

  // Клавиатура в поиске: ↑↓ — выбор строки, Enter — открыть, Esc — очистить
  var active = -1;
  function visLines() { return $$("#idx .ln:not([hidden])"); }
  function setActive(i) {
    var ls = visLines(), q = $("#q");
    $$(".ln.kb").forEach(function (e) { e.classList.remove("kb"); });
    active = ls.length ? Math.max(-1, Math.min(i, ls.length - 1)) : -1;
    if (active >= 0) {
      ls[active].classList.add("kb");
      ls[active].scrollIntoView({ block: "nearest" }); q.setAttribute("aria-activedescendant", ls[active].id);
    } else q.removeAttribute("aria-activedescendant");
  }
  function bindSearch() {
    var q = $("#q"), qT = 0;
    q.setAttribute("aria-expanded", "false");
    q.addEventListener("input", function () { F.q = q.value; clearTimeout(qT); qT = setTimeout(apply, 60); });
    q.addEventListener("keydown", function (e) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(active + 1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); setActive(active - 1); }
      else if (e.key === "Enter") {
        if (F.q !== q.value) { F.q = q.value; clearTimeout(qT); apply(); }   // Enter сразу после ввода — без ожидания
        var ls = visLines(), el = ls[active >= 0 ? active : 0];
        if (el && (F.q.trim() || active >= 0)) { e.preventDefault(); activate(S.byId[el.dataset.linkId], e); }
      } else if (e.key === "Escape") {
        if (q.value) { e.preventDefault(); q.value = ""; F.q = ""; clearTimeout(qT); apply(); } else q.blur();
      }
    });
    $("#clr").addEventListener("click", function () { q.value = ""; F.q = ""; apply(); q.focus(); });
    $(".filters").addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest(".chip");
      if (!b) return;
      var g = b.parentNode, key = g.id === "fEnv" ? "env" : "seg";
      F[key] = RP.core.toggleFilter(F[key], b.dataset.val, (key === "env" ? ENVS : SEGS).concat(NONE));
      paintChips(); apply();
    });
    // Ctrl/⌘+K, а также «/» вне поля ввода — фокус в поиск
    document.addEventListener("keydown", function (e) {
      var tag = document.activeElement && document.activeElement.tagName;
      var typing = /INPUT|TEXTAREA|SELECT/.test(tag || "");
      if (((e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyK" || (e.key || "").toLowerCase() === "k")) || (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey)) {
        if (layer || document.querySelector(".modal.on, .drawer.on")) return;
        e.preventDefault(); q.focus(); q.select();
      }
    });
  }

  // ---------- Слои: модальное окно, шторка групп (Esc / клик мимо закрывают, фокус удерживается внутри) ----------
  var layer = null, layerBack = null, layerOnClose = null;
  function focusables(el) {
    return $$("button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href], summary", el)
      .filter(function (x) { return x.offsetParent !== null; });
  }
  // opts: { focus?: элемент, onClose?(), noFocus?: true }
  function openLayer(el, opts) {
    opts = opts || {};
    if (layer && layer !== el) closeLayer(true);
    layerBack = layer === el ? layerBack : document.activeElement; layer = el; layerOnClose = opts.onClose || null; hideTip();
    $("#scrim").classList.add("on"); el.classList.add("on");
    if (opts.noFocus) return;
    var f = opts.focus || $("input, textarea, select", el) || focusables(el).filter(function (b) { return !b.classList.contains("x"); })[0] || focusables(el)[0];
    if (f) f.focus();
  }
  // keepFocus — не возвращать фокус (сразу открывается другой слой)
  function closeLayer(keepFocus) {
    if (!layer) return;
    var el = layer, cb = layerOnClose, back = layerBack;
    layer = null; layerOnClose = null; layerBack = null;
    el.classList.remove("on"); $("#scrim").classList.remove("on");
    if (cb) cb();
    if (keepFocus !== true && back && back.isConnected && back.focus) try { back.focus({ preventScroll: true }); } catch (e) {}
  }
  function trap(e) {
    var f = focusables(layer); if (!f.length) return;
    var a = document.activeElement, i = f.indexOf(a);
    if (e.shiftKey && (i <= 0)) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && (i < 0 || i === f.length - 1)) { e.preventDefault(); f[0].focus(); }
  }
  function bindLayers() {
    $("#scrim").addEventListener("click", function () { closeLayer(); });
    document.addEventListener("keydown", function (e) {
      if (!layer) return;
      if (e.key === "Escape") { e.preventDefault(); closeLayer(); }
      else if (e.key === "Tab") trap(e);
    });
  }
  S.openLayer = openLayer; S.closeLayer = closeLayer;
  S.layer = function () { return layer; };

  // RP.modal.open(node | html, opts?) — стеклянное окно #modal с кнопкой «Закрыть» (крестик); RP.modal.close()
  RP.modal = {
    open: function (node, opts) {
      var m = $("#modal");
      m.innerHTML = '<button class="btn ic x" type="button" aria-label="Закрыть" title="Закрыть">' + I("close") + "</button>";
      if (typeof node === "string") m.insertAdjacentHTML("beforeend", node); else if (node) m.appendChild(node);
      $(".x", m).addEventListener("click", function () { RP.modal.close(); });
      openLayer(m, opts);
      return m;
    },
    close: function () { if (layer === $("#modal")) closeLayer(); },
    isOpen: function () { return layer === $("#modal"); }
  };

  // ---------- Панель групп: поведение ----------
  function paintGroups() {
    var gp = $("#gp"), off = S.off || [];
    $$(".gr", gp).forEach(function (li) {
      var id = li.dataset.sec, s = S.secById[id], o = off.indexOf(id) >= 0, n = S.secN[id] || 0, eye = $(".gr-eye", li);
      if (!s) return;
      var vd = !!(S.secEl[id] && S.secEl[id].classList.contains("void"));
      li.classList.toggle("off", o); li.classList.toggle("zero", !o && !n); li.classList.toggle("void", vd);
      if (vd) li.title = "Все ссылки группы — в избранном и встречах"; else li.removeAttribute("title");
      $(".ic b", li).textContent = n; $(".c", li).textContent = n;
      $(".gr-go", li).setAttribute("aria-label", s.name + ", ссылок: " + n + (o ? ", скрыта в списке" : "") + (vd ? ", все ссылки в избранном и встречах" : ""));
      eye.innerHTML = I(o ? "eyeoff" : "eye"); eye.setAttribute("aria-pressed", o ? "false" : "true");
      eye.setAttribute("aria-label", (o ? "Показать" : "Скрыть") + " группу «" + s.name + "» в списке");
      eye.title = o ? "Показать в списке" : "Скрыть из списка";
    });
    var all = $("#gpAll"); all.hidden = !off.length;
    $("#gaN").textContent = "скрыто " + off.length;
    all.setAttribute("aria-label", "Показать все группы, скрыто " + off.length);
  }
  S.paintGroups = paintGroups;
  // Новый список скрытых разделов: запомнить, перестроить колонки
  function setOff(list) {
    S.off = list; RP.store.set("rp_groups", list);
    S.data.sections.forEach(function (s) { if (S.secEl[s.id]) S.secEl[s.id].classList.toggle("off", list.indexOf(s.id) >= 0); });
    paintGroups(); layout(); setActive(-1);
  }
  S.setOff = setOff;
  function toggleGroup(id) {
    var next = S.off.slice(), i = next.indexOf(id);
    if (i >= 0) next.splice(i, 1); else next.push(id);
    setOff(next);
  }
  // Alt+клик: оставить только эту группу; повторно — вернуть все
  function isolate(id) {
    var others = S.data.sections.map(function (s) { return s.id; }).filter(function (x) { return x !== id; });
    var only = S.off.length === others.length && S.off.indexOf(id) < 0;
    setOff(only ? [] : others);
    RP.toast(only ? "Показаны все группы" : "Только группа «" + S.secById[id].name + "»", "check");
  }
  function flash(el) {
    var rm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: document.body.classList.contains("fit") ? "nearest" : "start", behavior: rm ? "auto" : "smooth" });
    el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
    clearTimeout(el._ft); el._ft = setTimeout(function () { el.classList.remove("flash"); }, 1100);
  }
  function gotoGroup(id) {
    if (layer === $("#gp")) closeLayer();
    if (S.off.indexOf(id) >= 0) setOff(S.off.filter(function (x) { return x !== id; }));
    var sec = S.secEl[id];
    if (sec && sec.hidden && sec.classList.contains("void") && !S.filter.q.trim()) { RP.toast("Ссылки группы «" + S.secById[id].name + "» — в избранном и встречах", "info"); return; }
    if (!sec || sec.hidden) { RP.toast("В группе «" + S.secById[id].name + "» нет ссылок по текущему поиску", "info"); return; }
    requestAnimationFrame(function () { flash(sec); });
  }
  function bindGroups() {
    var gp = $("#gp"), gq = $("#gq"), gtip = $("#gtip"), peekT = 0;
    function hideGtip() { gtip.classList.remove("on"); }
    gp.addEventListener("click", function (e) {
      if (e.target.closest("#gpAll")) { setOff([]); return; }
      if (e.target.closest("#gpX")) { closeLayer(); return; }
      var li = e.target.closest(".gr");
      if (!li) return;
      hideGtip();
      if (e.target.closest(".gr-eye")) { toggleGroup(li.dataset.sec); return; }
      if (e.altKey) { e.preventDefault(); isolate(li.dataset.sec); return; }
      gotoGroup(li.dataset.sec);
    });
    // Поиск группы по названию (подстрока, без учёта регистра)
    gq.addEventListener("input", function () {
      var q = gq.value.trim().toLowerCase(), any = false;
      $$(".gr", gp).forEach(function (li) {
        var s = S.secById[li.dataset.sec], i = q ? s.name.toLowerCase().indexOf(q) : 0, on = i >= 0;
        li.hidden = !on; any = any || on;
        $(".nm", li).innerHTML = q && on ? esc(s.name.slice(0, i)) + "<mark>" + esc(s.name.slice(i, i + q.length)) + "</mark>" + esc(s.name.slice(i + q.length)) : esc(s.name);
      });
      $("#gpNone").hidden = any;
    });
    gq.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && gq.value) { e.preventDefault(); e.stopPropagation(); gq.value = ""; gq.dispatchEvent(new Event("input")); }
      else if (e.key === "Enter") { var f = $$(".gr", gp).filter(function (li) { return !li.hidden; })[0]; if (f) { e.preventDefault(); gotoGroup(f.dataset.sec); } }
    });
    // Кнопка панели: открыть шторку (<767px) или сменить состояние open → compact → hidden
    $("#gpBtn").addEventListener("click", function () {
      var m = railMode(), btn = $("#gpBtn");
      if (m === "drawer") {
        if (layer === gp) { closeLayer(); return; }
        openLayer(gp, { noFocus: true, onClose: function () { btn.setAttribute("aria-expanded", "false"); } });
        btn.setAttribute("aria-expanded", "true");
        setTimeout(function () { var f = $(".gr:not([hidden]) .gr-go", gp); if (layer === gp && f) f.focus(); }, 30);   // после смены visibility
        return;
      }
      railMem = RAIL_NEXT[m]; layout();
    });
    // Узкая панель: подсказка с названием сразу, раскрытие поверх указателя — после задержки курсора
    gp.addEventListener("pointerover", function (e) {
      if (!gp.classList.contains("m-compact") || gp.classList.contains("peek") || e.pointerType === "touch") return hideGtip();
      var go = e.target.closest(".gr-go");
      if (!go) return hideGtip();
      var r = go.getBoundingClientRect(), id = go.parentNode.dataset.sec, sm = document.createElement("small");
      gtip.textContent = go.dataset.name; sm.textContent = S.off.indexOf(id) >= 0 ? "скрыта" : go.parentNode.classList.contains("void") ? "в избранном" : (S.secN[id] || 0); gtip.appendChild(sm);
      gtip.style.transform = "translate(" + Math.round(gp.getBoundingClientRect().right + 8) + "px," + Math.round(r.top + r.height / 2 - 15) + "px)";
      gtip.classList.add("on");
    });
    gp.addEventListener("mouseenter", function () {
      if (!gp.classList.contains("m-compact")) return;
      clearTimeout(peekT); peekT = setTimeout(function () { hideGtip(); gp.classList.add("peek"); }, 450);
    });
    gp.addEventListener("mouseleave", function () {
      clearTimeout(peekT); hideGtip();
      if (!gp.contains(document.activeElement)) gp.classList.remove("peek");
    });
    // Узкая панель обрезает строки по ширине: не даём фокусу/прокрутке сдвинуть их вбок
    [$(".gp-in", gp), $("#gpList"), $(".gp-top", gp)].forEach(function (el) { el.addEventListener("scroll", function () { if (el.scrollLeft) el.scrollLeft = 0; }); });
    gp.addEventListener("focusin", function () { if (gp.classList.contains("m-compact")) { hideGtip(); gp.classList.add("peek"); } });
    gp.addEventListener("focusout", function (e) { if (!gp.contains(e.relatedTarget) && !gp.matches(":hover")) gp.classList.remove("peek"); });
  }

  // ---------- Встроенные инструменты (§7) ----------
  var ROLE_EMP = "673892", ROLE_NAME = "EFS_NB_SUP_BUSINESS_ADMIN_GAMIFICATION";
  var ROLE_URL = "https://iam-enigma-psi.omega.sbrf.ru/rmkib.auth/api/v1/service/auth/explain/html";
  function decoderForm(l) {
    var box = document.createElement("div");
    box.innerHTML = '<h2 id="mTitle"></h2><p>Ввод HEX через запятую → двоичное представление по 8 бит и список включённых битов.</p>' +
      '<label class="f">Значение permission (HEX)<textarea id="tIn" spellcheck="false" placeholder="Например: 43720e3f, 5228"></textarea></label>' +
      '<div class="out" id="tOut" role="status" hidden></div>' +
      '<div class="row"><button class="btn" type="button" id="tClear">Очистить</button><button class="btn" type="button" id="tClose">Закрыть</button>' +
      '<button class="btn pri" type="button" id="tGo">Расшифровать</button></div>';
    $("#mTitle", box).textContent = l.title;
    var inp = $("#tIn", box), out = $("#tOut", box);
    function run() {
      var text;
      try {
        var r = RP.core.decodePermission(inp.value);
        text = "Бинарное представление:\n" + r.binary + "\n\nВключённые биты:\n" + r.bits.join(", ");
        out.classList.remove("err");
      } catch (e) { text = "Ошибка! Некорректный ввод."; out.classList.add("err"); }
      out.textContent = text; out.hidden = false;
    }
    $("#tGo", box).addEventListener("click", run);
    $("#tClear", box).addEventListener("click", function () { inp.value = ""; out.textContent = ""; out.hidden = true; inp.focus(); });
    $("#tClose", box).addEventListener("click", function () { RP.modal.close(); });
    // Ctrl/⌘+Enter — расшифровать
    inp.addEventListener("keydown", function (e) { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); } });
    return box;
  }
  function roleForm(l) {
    var box = document.createElement("div");
    box.innerHTML = '<h2 id="mTitle"></h2><p>Открывает на стенде ПСИ объяснение, есть ли у сотрудника роль.</p>' +
      '<label class="f">Табельный номер<input id="tEmp" inputmode="numeric" autocomplete="off" spellcheck="false"></label>' +
      '<label class="f">Роль<input id="tRole" autocomplete="off" spellcheck="false"></label>' +
      '<div class="row"><button class="btn" type="button" id="tDef">По умолчанию</button><button class="btn" type="button" id="tClose">Закрыть</button>' +
      '<button class="btn pri" type="button" id="tOpen">Открыть</button></div>';
    $("#mTitle", box).textContent = l.title;
    var emp = $("#tEmp", box), role = $("#tRole", box), go = $("#tOpen", box);
    function sync() { go.disabled = !(emp.value.trim() && role.value.trim()); }
    function open() {
      if (go.disabled) return;
      window.open(ROLE_URL + "?employee-number=" + encodeURIComponent(emp.value.trim()) + "&role=" + encodeURIComponent(role.value.trim()), "_blank", "noopener");
    }
    emp.value = ROLE_EMP; role.value = ROLE_NAME; sync();
    emp.addEventListener("input", sync); role.addEventListener("input", sync);
    [emp, role].forEach(function (i) { i.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); open(); } }); });
    go.addEventListener("click", open);
    $("#tDef", box).addEventListener("click", function () { emp.value = ROLE_EMP; role.value = ROLE_NAME; sync(); emp.focus(); });
    $("#tClose", box).addEventListener("click", function () { RP.modal.close(); });
    return box;
  }
  RP.tools = {
    open: function (l) {
      var f = l.tool === "decoder" ? decoderForm : l.tool === "role" ? roleForm : null;
      if (f) RP.modal.open(f(l));
    }
  };

  // ---------- Администрирование (§8): шторка за замком — редактор ссылок и площадка скриптов ----------
  var linksCacheKey = 'relief-catalog-links-v1:' + location.pathname;
  var loadedLinks, restoredLinks;
  function linksPath() { return document.body.hasAttribute('data-area') ? 'data/links.js' : '../data/links.js'; }
  (function () {
    var A = {
      base: null,     // версия из файла, с которой открыта страница
      work: null,     // рабочая копия — её показывает страница после первой правки
      shown: null,    // снимок того, что сейчас отрисовано (для сброса статусов изменённых ссылок)
      n: 0, tab: "links", view: "list", edit: null, q: "", sec: "", secPick: null,
      open: { secs: false, fav: false, meets: false }, scripts: {},
      draft: null     // черновик открытой формы ссылки: переживает Esc, клик мимо и смену вкладки
    };
    var ENV_OPT = [["", "—"], ["PROM", "PROM"], ["PSI", "ПСИ"], ["IFT", "ИФТ"]];
    var SEG_OPT = [["", "—"], ["ALPHA", "Alpha"], ["SIGMA", "Sigma"]];
    var OWN = ["id", "section", "title", "url", "env", "seg", "copy", "icon", "note", "fav", "favHide", "meet", "meetHide", "tool", "check"];
    function clone(o) { return JSON.parse(JSON.stringify(o)); }
    function sameLinks(a,b) {
      var snapshot = function (data) {
        var d = RP.core.normalize(data);
        return [d.version,d.sections,d.favorites,d.settings,d.links,d.adminScripts || []];
      };
      return window.ReliefBackupDiff ? ReliefBackupDiff.equal(snapshot(a),snapshot(b)) : RP.core.serializeLinks(a) === RP.core.serializeLinks(b);
    }
    function W() { return A.work; }
    function idxOf(id) { for (var i = 0; i < W().links.length; i++) if (W().links[i].id === id) return i; return -1; }
    function linkById(id) { return W().links[idxOf(id)]; }
    function secName(id) { for (var i = 0; i < W().sections.length; i++) if (W().sections[i].id === id) return W().sections[i].name; return id; }
    function plural(n, a, b, c) { var m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; }
    function opts(list, val) {
      return list.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === (val || "") ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("");
    }
    function ib(cls, icon, label, k, dis) {
      return '<button class="btn ic ' + cls + '" type="button" aria-label="' + esc(label) + '" title="' + esc(label) + '" data-k="' + esc(k) + '"' + (dis ? " disabled" : "") + ">" + I(icon) + "</button>";
    }
    function init() {
      if (A.work) return;
      A.base = clone(loadedLinks || S.data); A.work = clone(S.data); A.shown = clone(S.data);
      A.n = restoredLinks && !sameLinks(A.work,A.base) ? 1 : 0;
    }

    // ----- Изменения: счётчик, предупреждение при закрытии вкладки, перерисовка страницы -----
    function onUnload(e) { e.preventDefault(); e.returnValue = ""; return ""; }
    function paintDirty() {
      if(catalogServer) A.local=catalogServer.acknowledged('links');
      else if(!demoCatalog) window.onbeforeunload = A.n && !A.local ? onUnload : null;
      document.dispatchEvent(new CustomEvent('relief-links-state',{detail:{changed:!!A.n,local:!!A.local}}));
      var el = $("#aDirty"); if (!el) return;
      el.textContent = catalogServer ? A.saveBlocked ? 'Правки только в памяти. Сохраните снова после завершения переноса.' : catalogServer.label('links') : demoCatalog ? 'Демо · изменения до обновления' : A.n ? "Файл не обновлён · правок: " + A.n : "Файл актуален"; el.classList.toggle("on", !!A.n);
      $("#aRevert").disabled = !A.n;
      var v = RP.core.validate(W()), box = $("#aVal");
      $("#aDown").disabled = !v.ok;
      box.innerHTML = v.errors.concat(v.warnings).map(function (x, i) { return '<li class="' + (i < v.errors.length ? "err" : "") + '">' + esc(x) + "</li>"; }).join("");
      box.hidden = !box.children.length;
    }
    if(catalogServer)document.addEventListener(catalogServer.event,()=>{if(A.work)paintDirty();});
    var reT = 0;
    function recheck() { clearTimeout(reT); if (!S.check()) reT = setTimeout(recheck, 1000); }   // идёт проверка — повторить после
    // Применить рабочую копию: статусы изменённых/новых ссылок сбрасываются и перепроверяются
    // light — без перерисовки списка админки (переименование раздела: ожидающий клик не теряется)
    function apply(counted, light) {
      var prev = {}, again = false;
      (A.shown.links || []).forEach(function (l) { prev[l.id] = l; });
      W().links.forEach(function (l) {
        var p = prev[l.id];
        if (p && p.url === l.url && p.check === l.check && p.tool === l.tool) return;
        RP.status.set(l.id, undefined); delete S.st[l.id];
        if (checkable(l)) again = true;
      });
      if (counted) A.n = sameLinks(W(),A.base) ? 0 : A.n + 1;
      if(catalogServer)A.saveBlocked=!catalogServer.save('links',W());
      else if(!demoCatalog)try {
        if(A.n)localStorage.setItem(linksCacheKey, JSON.stringify({base:RP.core.serializeLinks(A.base),work:W()}));
        else localStorage.removeItem(linksCacheKey);
        A.local=!!A.n;
      } catch (_) { A.local=false; }
      render(W()); A.shown = clone(W());
      if (again) recheck();
      paintDirty(); if (!light) paintBody();
    }
    if(catalogServer)window.addEventListener('beforeunload',e=>{if(A.saveBlocked)onUnload(e);});
    function commit() { apply(true); }

    // ----- Шторка -----
    function build() {
      var d = $("#drawer");
      d.classList.add("adm");
      d.innerHTML = '<button class="btn ic x" type="button" aria-label="Закрыть" title="Закрыть">' + I("close") + "</button>" +
        '<h2 id="dTitle">Администрирование</h2><p>' + (catalogServer ? '«Сохранить» применяет правки и ставит их в очередь локального сервера. links.js — отдельная выгрузка.' : demoCatalog ? 'Правки деморежима действуют до обновления страницы.' : '«Сохранить» применяет правки и сохраняет копию в этом браузере. Для переноса скачайте links.js.') + '</p>' +
        '<div class="atabs" role="tablist" aria-label="Разделы администрирования">' +
        '<button type="button" role="tab" id="atLinks" aria-controls="apLinks">Ссылки</button>' +
        '<button type="button" role="tab" id="atScripts" aria-controls="apScripts">Скрипты</button></div>' +
        '<div role="tabpanel" id="apLinks" aria-labelledby="atLinks">' +
        '<div class="abar"><span class="adirty" id="aDirty" role="status"></span>' +
        '<button class="btn" type="button" id="aRevert">' + I("refresh") + "Отменить изменения</button>" +
        '<button class="btn pri" type="button" id="aDown">' + I("export") + "Скачать links.js</button></div>" +
        '<p class="ahint">Замените <code>' + linksPath() + '</code> скачанным файлом и обновите страницу.</p>' +
        '<ul class="aval" id="aVal" hidden></ul><div id="aBody"></div></div>' +
        '<div role="tabpanel" id="apScripts" aria-labelledby="atScripts" hidden></div>';
      $(".x", d).addEventListener("click", function () { closeLayer(); });
      $("#aDown").addEventListener("click", download);
      $("#aRevert").addEventListener("click", revert);
      var tabs = [$("#atLinks"), $("#atScripts")];
      tabs.forEach(function (t, i) {
        t.addEventListener("click", function () { setTab(i ? "scripts" : "links"); });
        t.addEventListener("keydown", function (e) {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault(); var o = tabs[1 - i]; o.click(); o.focus();
        });
      });
      $("#aBody").addEventListener("click", onBodyClick);
      setTab(A.tab); paintDirty();
    }
    function setTab(t) {
      A.tab = t;
      var links = t === "links";
      $("#atLinks").setAttribute("aria-selected", links ? "true" : "false"); $("#atLinks").tabIndex = links ? 0 : -1;
      $("#atScripts").setAttribute("aria-selected", links ? "false" : "true"); $("#atScripts").tabIndex = links ? -1 : 0;
      $("#apLinks").hidden = !links; $("#apScripts").hidden = links;
      if (links) paintBody(); else paintScripts();
    }
    function openAdmin() {
      if (!S.data) return;
      init(); A.secPick = null;
      // Незаконченная форма открывается снова с введёнными значениями
      if (A.draft) { A.view = "form"; A.edit = A.draft.edit; } else { A.view = "list"; A.edit = null; }
      build();
      var lock = $("#lock");
      var icon = lock.dataset.adminIcon;
      openLayer($("#drawer"), { onClose: function () { lock.innerHTML = I(icon || "lock"); lock.setAttribute("aria-expanded", "false"); } });
      lock.innerHTML = I(icon || "unlock"); lock.setAttribute("aria-expanded", "true");
    }

    // Перерисовка содержимого вкладки «Ссылки» с сохранением фокуса (data-k)
    function paintBody() {
      var body = $("#aBody");
      if (!body || A.tab !== "links") return;
      var a = document.activeElement, k = a && body.contains(a) && a.dataset ? a.dataset.k : null;
      var sc = $("#drawer").scrollTop;
      // Состояние раскрытия «Разделы» / «Избранное» берём из DOM: событие toggle приходит асинхронно
      if ($("#aSecs", body)) A.open.secs = $("#aSecs", body).open;
      if ($("#aFav", body)) A.open.fav = $("#aFav", body).open;
      if ($("#aMeets", body)) A.open.meets = $("#aMeets", body).open;
      if (A.view === "form") formView(body); else listView(body);
      $("#drawer").scrollTop = sc;
      if (k) { var f = $('[data-k="' + (window.CSS && CSS.escape ? CSS.escape(k) : k) + '"]', body); if (f) f.focus({ preventScroll: true }); }
    }

    // ----- Избранное и встречи (§12): флаги ссылки, порядок favorites; ★ и встреча взаимоисключающие -----
    function setFav(l, on) {
      var D = W();
      D.favorites = (D.favorites || []).filter(function (x) { return x !== l.id; });
      if (on) { l.fav = true; D.favorites.push(l.id); if (l.meet) { delete l.meet; delete l.meetHide; } }
      else { delete l.fav; delete l.favHide; }
    }
    function setMeet(l, on) {
      if (on) { l.meet = true; if (l.fav) setFav(l, false); }
      else { delete l.meet; delete l.meetHide; }
    }
    // Предупреждение о закреплённых, не поместившихся в строку избранного
    function overText() {
      var o = (S.pick && S.pick.overflow) || [], n = o.length;
      return n ? "Не " + plural(n, "поместилась", "поместились", "поместились") + " " + n + " из " + (n + S.pick.pinnedShown.length) +
        " — в строке " + S.slots + " " + plural(S.slots, "место", "места", "мест") + "; " + plural(n, "она остаётся", "они остаются", "они остаются") + " в своём разделе" : "";
    }
    function paintOver() {
      var el = $("#aFavOver"); if (!el) return;
      var t = overText(), over = (S.pick && S.pick.overflow) || [];
      $("span", el).textContent = t; el.hidden = !t;
      $$("#aFav [data-fid]").forEach(function (li) { li.classList.toggle("over", over.indexOf(li.dataset.fid) >= 0); });
    }
    S.onFav = paintOver;

    // ----- Список ссылок: поиск, фильтр по разделу, разделы, избранное, встречи -----
    function listView(body) {
      var D = W();
      body.innerHTML =
        '<div class="atools"><label class="as">' + I("search") + '<span class="sr">Найти ссылку в редакторе</span>' +
        '<input id="aQ" type="search" autocomplete="off" spellcheck="false" placeholder="Название, адрес или id" data-k="q"></label>' +
        '<label class="sr" for="aSec">Раздел</label><select id="aSec" data-k="sec">' +
        opts([["", "Все разделы"]].concat(D.sections.map(function (s) { return [s.id, s.name]; })), A.sec) + "</select>" +
        '<button class="btn pri" type="button" id="aAdd" data-k="add">' + I("plus") + "Добавить</button></div>" +
        '<ul class="alist" id="aList" aria-label="Ссылки"></ul>' +
        '<details class="adet" id="aSecs"' + (A.open.secs ? " open" : "") + "><summary>Разделы <em>" + D.sections.length + "</em></summary>" + secsHtml() + "</details>" +
        '<details class="adet" id="aFav"' + (A.open.fav ? " open" : "") + "><summary>Избранное <em>" + (D.favorites || []).length + "</em></summary>" + favHtml() + "</details>" +
        '<details class="adet" id="aMeets"' + (A.open.meets ? " open" : "") + "><summary>Встречи <em>" + D.links.filter(function (l) { return l.meet; }).length + "</em></summary>" + meetsHtml() + "</details>";
      var q = $("#aQ", body); q.value = A.q;
      q.addEventListener("input", function () { A.q = q.value; paintRows(); });
      $("#aSec", body).addEventListener("change", function (e) { A.sec = e.target.value; paintRows(); });
      $("#aAdd", body).addEventListener("click", function () { A.view = "form"; A.edit = null; paintBody(); });
      $$(".s-name", body).forEach(function (inp) {
        inp.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); renameSec(inp); } });
        inp.addEventListener("change", function () { renameSec(inp); });
      });
      $("#aFavAuto", body).addEventListener("change", function (e) { W().settings = W().settings || {}; W().settings.favAuto = e.target.checked; commit(); });
      paintOver();
      var sNew = $("#sNew", body);
      sNew.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); addSec(); } });
      paintRows();
    }
    function paintRows() {
      var D = W(), q = A.q.trim().toLowerCase(), html = "", any = false;
      D.sections.forEach(function (s) {
        if (A.sec && A.sec !== s.id) return;
        var all = D.links.filter(function (l) { return l.section === s.id; });
        var rows = all.filter(function (l) { return !q || (l.title + " " + (l.url || "") + " " + l.id).toLowerCase().indexOf(q) >= 0; });
        if (!rows.length) return;
        any = true;
        html += '<li class="ahd">' + I(RP.icons.has(s.icon) ? s.icon : "link") + "<span>" + esc(s.name) + "</span></li>";
        rows.forEach(function (l) {
          var i = all.indexOf(l);
          html += '<li class="arow" data-lid="' + esc(l.id) + '">' +
            '<button class="a-open" type="button" data-k="o:' + esc(l.id) + '" aria-label="Изменить «' + esc(l.title) + '»"><span data-link-icon="' + esc(S.iconOf(l)) + '" title="' + esc(RP.icons.label(S.iconOf(l))) + '">' + I(S.iconOf(l)) + '</span>' +
            '<span class="at">' + esc(l.title) + "</span>" + (l.tool ? '<span class="ab">инструмент</span>' : "") +
            (l.copy ? I("copy", "ui-i cp") : "") +
            (l.url ? '<span class="a-address" aria-hidden="true" title="' + esc(l.url) + '">' + esc(RP.core.parseUrl(l.url).host) + '</span>' : "") +
            tagsHtml(l) + "</button>" +
            tg("a-fav", "star", l.fav === true && !l.meet, (l.fav && !l.meet ? "Убрать из избранного" : "В избранное") + ": «" + l.title + "»", "f:" + l.id) +
            tg("a-meet", "video", !!l.meet, (l.meet ? "Убрать из встреч" : "Сделать встречей") + ": «" + l.title + "»", "m:" + l.id, !!l.tool) +
            ib("a-up", "up", "Выше: «" + l.title + "»", "u:" + l.id, i === 0) +
            ib("a-dn", "down", "Ниже: «" + l.title + "»", "d:" + l.id, i === all.length - 1) +
            ib("a-del", "trash", "Удалить «" + l.title + "»", "x:" + l.id) + "</li>";
        });
      });
      $("#aList").innerHTML = any ? html : '<li class="anone">Нет ссылок' + (q ? " по запросу «" + esc(A.q.trim()) + "»" : "") + "</li>";
    }
    function secsHtml() {
      var D = W(), cnt = {};
      D.links.forEach(function (l) { cnt[l.section] = (cnt[l.section] || 0) + 1; });
      return '<ul class="slist">' + D.sections.map(function (s, i) {
        var n = cnt[s.id] || 0, open = A.secPick === s.id;
        return '<li class="srow" data-sid="' + esc(s.id) + '">' +
          '<button class="btn ic s-ic" type="button" aria-expanded="' + open + '" aria-label="Иконка раздела «' + esc(s.name) + '»" title="Сменить иконку" data-k="si:' + esc(s.id) + '">' + I(RP.icons.has(s.icon) ? s.icon : "link") + "</button>" +
          '<input class="s-name" value="' + esc(s.name) + '" aria-label="Название раздела «' + esc(s.name) + '»" spellcheck="false" data-k="sn:' + esc(s.id) + '">' +
          '<span class="s-n" title="Ссылок в разделе">' + n + "</span>" +
          ib("s-up", "up", "Раздел выше: «" + s.name + "»", "su:" + s.id, i === 0) +
          ib("s-dn", "down", "Раздел ниже: «" + s.name + "»", "sd:" + s.id, i === D.sections.length - 1) +
          ib("s-del", "trash", n ? "Удалить можно только пустой раздел" : "Удалить раздел «" + s.name + "»", "sx:" + s.id, n > 0) +
          (open ? pickHtml(s.icon, false, "Иконка раздела «" + s.name + "»") : "") + "</li>";
      }).join("") + "</ul>" +
        '<div class="sadd"><label class="sr" for="sNew">Название нового раздела</label><input id="sNew" placeholder="Новый раздел" autocomplete="off" data-k="sNew">' +
        '<button class="btn" type="button" id="sAdd" data-k="sAdd">' + I("plus") + "Добавить раздел</button></div>";
    }
    // Переключатель-иконка в строке списка (★ избранное, камера — встреча)
    function tg(cls, icon, on, label, k, dis) {
      return '<button class="btn ic tg ' + cls + '" type="button" aria-pressed="' + on + '" aria-label="' + esc(label) + '" title="' + esc(label) + '" data-k="' + esc(k) + '"' + (dis ? " disabled" : "") + ">" + I(icon) + "</button>";
    }
    function favHtml() {
      var D = W(), fav = D.favorites || [], auto = !(D.settings && D.settings.favAuto === false);
      var free = D.links.filter(function (l) { return !l.meet && fav.indexOf(l.id) < 0; });
      return '<p class="ahint">Закреплённые ссылки идут первыми, по этому порядку, и пока показаны в «Избранном» — скрыты из своих разделов (в форме ссылки можно оставить и там). Мест — сколько плиток помещается в строку.</p>' +
        '<p class="awarn" id="aFavOver" role="status" hidden>' + I("alert") + "<span></span></p>" +
        '<ol class="flist">' + fav.map(function (id, i) {
          var l = D.links[idxOf(id)];
          return '<li data-fid="' + esc(id) + '">' + I("star", "ui-i fi") + '<span class="at">' + (l ? esc(l.title) + tagsHtml(l) : esc(id) + ' <span class="ab err">нет такой ссылки</span>') +
            '<span class="ab ov">не поместилась</span></span>' +
            ib("f-up", "up", "Выше в избранном", "fu:" + id, i === 0) + ib("f-dn", "down", "Ниже в избранном", "fd:" + id, i === fav.length - 1) +
            ib("f-del", "close", "Убрать из избранного", "fx:" + id) + "</li>";
        }).join("") + "</ol>" +
        '<label class="sw"><input type="checkbox" id="aFavAuto" data-k="favAuto"' + (auto ? " checked" : "") + "> Добирать по частоте кликов — свободные места занимают самые открываемые ссылки</label>" +
        '<div class="sadd"><label class="sr" for="fsAdd">Ссылка для избранного</label><select id="fsAdd" data-k="fsAdd"><option value="">Выберите ссылку…</option>' +
        D.sections.map(function (s) {
          var ls = free.filter(function (l) { return l.section === s.id; });
          return ls.length ? '<optgroup label="' + esc(s.name) + '">' + ls.map(function (l) {
            return '<option value="' + esc(l.id) + '">' + esc(l.title) + (l.env ? " · " + ENV_LBL[l.env] : "") + (l.seg ? " · " + SEG_LBL[l.seg] : "") + "</option>";
          }).join("") + "</optgroup>" : "";
        }).join("") + '</select><button class="btn" type="button" id="fsAddBtn" data-k="fsAddBtn">' + I("plus") + "Закрепить</button></div>";
    }
    function meetsHtml() {
      var ms = W().links.filter(function (l) { return l.meet; });
      return '<p class="ahint">Полоса «Встречи» под избранным, в этом порядке. Встреча скрыта из своего раздела, если в форме не снят флажок «Скрыть из раздела».</p>' +
        (ms.length ? '<ol class="flist">' + ms.map(function (l, i) {
          return '<li data-mid="' + esc(l.id) + '">' + I(S.iconOf(l), "ui-i fi") + '<span class="at">' + esc(l.title) + (l.meetHide === false ? '<span class="ab">и в разделе</span>' : "") + "</span>" +
            ib("m-up", "up", "Выше: «" + l.title + "»", "mu:" + l.id, i === 0) + ib("m-dn", "down", "Ниже: «" + l.title + "»", "md:" + l.id, i === ms.length - 1) +
            ib("m-del", "close", "Убрать из встреч: «" + l.title + "»", "mx:" + l.id) + "</li>";
        }).join("") + "</ol>" : '<p class="ahint">Встреч нет — отметьте ссылку значком камеры в списке.</p>');
    }
    // Выбор иконки: сверху «Часто используемые» (раскрыт), ниже тематические блоки (свёрнуты); <details> — с клавиатуры Enter/Space
    function pickHtml(cur, withDefault, label) {
      function btn(n) {
        var name = esc(RP.icons.label(n));
        return '<button type="button" data-icon="' + n + '" aria-pressed="' + (cur === n) +
          '" aria-label="' + name + '" title="' + name + '">' + I(n) + "</button>";
      }
      function block(title, names, open, cls) {
        return '<details class="ipg' + (cls ? " " + cls : "") + '"' + (open ? " open" : "") + "><summary>" + I("down", "ui-i ipc") + esc(title) + "<em>" + names.length + "</em></summary>" +
          '<div class="ipg-b">' + names.map(btn).join("") + "</div></details>";
      }
      var used = RP.icons.usage(W()).map(function (u) { return u[0]; });
      return '<div class="ipick" role="group" aria-label="' + esc(label) + '">' +
        (withDefault ? '<button type="button" class="ip-def" data-icon="" aria-pressed="' + !cur + '" title="Как у раздела">как у раздела</button>' : "") +
        (used.length ? block("Часто используемые", used, true, "ipg-top") : "") +
        RP.icons.groups().map(function (g) { return block(g[0], g[1], false); }).join("") + "</div>";
    }
    function swap(arr, i, j) { if (j < 0 || j >= arr.length) return false; var t = arr[i]; arr[i] = arr[j]; arr[j] = t; return true; }
    // Сдвиг ссылки внутри её раздела (порядок в массиве = порядок вывода)
    function moveLink(id, dir) {
      var L = W().links, i = idxOf(id), j = i + dir;
      while (j >= 0 && j < L.length && L[j].section !== L[i].section) j += dir;
      if (swap(L, i, j)) commit();
    }
    function onBodyClick(e) {
      var b = e.target.closest("button"); if (!b || b.disabled) return;
      var D = W(), row = b.closest("[data-lid]"), srow = b.closest("[data-sid]"), frow = b.closest("[data-fid]"), mrow = b.closest("[data-mid]");
      if (row) {
        var id = row.dataset.lid;
        if (b.classList.contains("a-open")) { A.view = "form"; A.edit = id; paintBody(); }
        else if (b.classList.contains("a-fav")) { var lf = linkById(id), wasM = !!lf.meet; setFav(lf, !(lf.fav && !lf.meet)); commit(); if (wasM && lf.fav) RP.toast("«" + lf.title + "» — в избранном, убрана из встреч", "star"); }
        else if (b.classList.contains("a-meet")) { var lm = linkById(id), wasF = !!lm.fav; setMeet(lm, !lm.meet); commit(); if (wasF && lm.meet) RP.toast("«" + lm.title + "» — встреча, убрана из избранного", "video"); }
        else if (b.classList.contains("a-up")) moveLink(id, -1);
        else if (b.classList.contains("a-dn")) moveLink(id, 1);
        else if (b.classList.contains("a-del")) {
          var l = linkById(id);
          D.links.splice(idxOf(id), 1);
          D.favorites = (D.favorites || []).filter(function (x) { return x !== id; });
          commit(); RP.toast("Удалено: " + l.title, "trash");
        }
        return;
      }
      if (srow) {
        var sid = srow.dataset.sid, si = D.sections.map(function (s) { return s.id; }).indexOf(sid);
        if (b.classList.contains("s-ic")) { A.secPick = A.secPick === sid ? null : sid; paintBody(); }
        else if (b.dataset.icon != null && b.closest(".ipick")) { D.sections[si].icon = b.dataset.icon; A.secPick = null; commit(); var f = $('[data-k="si:' + sid + '"]'); if (f) f.focus(); }
        else if (b.classList.contains("s-up")) { if (swap(D.sections, si, si - 1)) commit(); }
        else if (b.classList.contains("s-dn")) { if (swap(D.sections, si, si + 1)) commit(); }
        else if (b.classList.contains("s-del")) { var nm = D.sections[si].name; D.sections.splice(si, 1); if (A.sec === sid) A.sec = ""; commit(); RP.toast("Раздел удалён: " + nm, "trash"); }
        return;
      }
      if (frow) {
        var fav = D.favorites, fi = fav.indexOf(frow.dataset.fid);
        if (b.classList.contains("f-up")) { if (swap(fav, fi, fi - 1)) commit(); }
        else if (b.classList.contains("f-dn")) { if (swap(fav, fi, fi + 1)) commit(); }
        else if (b.classList.contains("f-del")) { var lx = linkById(frow.dataset.fid); if (lx) setFav(lx, false); else fav.splice(fi, 1); commit(); }
        return;
      }
      if (mrow) {
        // Порядок встреч = порядок ссылок meet в данных: меняемся местами с соседней встречей
        var L = D.links, mi = idxOf(mrow.dataset.mid), dir = b.classList.contains("m-up") ? -1 : 1, mj = mi + dir;
        if (b.classList.contains("m-del")) { setMeet(L[mi], false); commit(); return; }
        while (mj >= 0 && mj < L.length && !L[mj].meet) mj += dir;
        if (swap(L, mi, mj)) commit();
        return;
      }
      if (b.id === "sAdd") addSec();
      else if (b.id === "fsAddBtn") {
        var v = $("#fsAdd").value; if (!v) { $("#fsAdd").focus(); return; }
        setFav(linkById(v), true); commit();
      }
    }
    function renameSec(inp) {
      var sid = inp.closest("[data-sid]").dataset.sid, s = W().sections.filter(function (x) { return x.id === sid; })[0];
      if (!s) return;
      var v = inp.value.trim();
      if (!v) { inp.value = s.name; RP.toast("Название раздела не может быть пустым", "alert"); return; }
      if (v === s.name) return;
      s.name = v; apply(true, true);
      // Подписи с названием раздела обновляем на месте, не пересоздавая строки
      var row = inp.closest("[data-sid]"), lb = function (sel, t) { var b = $(sel, row); if (b) { b.setAttribute("aria-label", t); if (b.title && sel !== ".s-ic") b.title = t; } };
      inp.setAttribute("aria-label", "Название раздела «" + v + "»");
      lb(".s-ic", "Иконка раздела «" + v + "»"); lb(".s-up", "Раздел выше: «" + v + "»"); lb(".s-dn", "Раздел ниже: «" + v + "»");
      if (!$(".s-del", row).disabled) lb(".s-del", "Удалить раздел «" + v + "»");
      var pk = $(".ipick", row); if (pk) pk.setAttribute("aria-label", "Иконка раздела «" + v + "»");
      $$("#aSec option").forEach(function (o) { if (o.value === sid) o.textContent = v; });
      $$("#fsAdd optgroup").forEach(function (g) {
        var first = g.querySelector("option"), l = first && linkById(first.value);
        if (l && l.section === sid) g.label = v;
      });
      paintRows();
    }
    function addSec() {
      var inp = $("#sNew"), v = inp.value.trim();
      if (!v) { inp.focus(); return; }
      var id = RP.core.slug(v, W().sections.map(function (s) { return s.id; }));
      W().sections.push({ id: id, name: v, icon: "link" });
      commit(); RP.toast("Раздел добавлен: " + v, "check");
    }

    // ----- Форма ссылки -----
    function fld(id, label, input, err) {
      return '<label class="f" for="' + id + '">' + label + input + "</label>" + (err ? '<small class="fe" id="' + id + 'Err" aria-live="polite"></small>' : "");
    }
    function formView(body) {
      var D = W(), cur = A.edit ? linkById(A.edit) : null;
      if (A.edit && !cur) { A.view = "list"; A.draft = null; return listView(body); }
      var l = cur ? clone(cur) : { id: "", section: A.sec || (D.sections[D.sections.length - 1] || {}).id, title: "", url: "" };
      if (!cur && !A.sec) { var last = D.sections.filter(function (s) { return s.id !== "tools"; }).pop(); if (last) l.section = last.id; }
      body.innerHTML =
        '<div class="afh"><button class="btn ic" type="button" id="eBack" aria-label="К списку ссылок" title="К списку">' + I("left") + "</button>" +
        "<h3>" + (cur ? "Изменить ссылку" : "Новая ссылка") + "</h3>" + (cur ? '<small class="aid">id: <code>' + esc(cur.id) + "</code></small>" : '<small class="aid">id создаётся из названия</small>') + "</div>" +
        '<form id="eForm" novalidate>' +
        fld("eTitle", "Название", '<input id="eTitle" autocomplete="off" aria-describedby="eTitleErr">', true) +
        (l.tool ? '<p class="ahint">Встроенный инструмент «' + esc(l.tool) + "» — адрес не нужен.</p>"
          : fld("eUrl", "Адрес (http/https)", '<input id="eUrl" autocomplete="off" spellcheck="false" inputmode="url" aria-describedby="eUrlErr">', true)) +
        fld("eSec", "Раздел", '<select id="eSec" aria-describedby="eSecErr">' + opts(D.sections.map(function (s) { return [s.id, s.name]; }), l.section) + "</select>", true) +
        '<div class="f2">' + fld("eEnv", "Стенд", '<select id="eEnv">' + opts(ENV_OPT, l.env) + "</select>") +
        fld("eSeg", "Сегмент", '<select id="eSeg">' + opts(SEG_OPT, l.seg) + "</select>") + "</div>" +
        fld("eCopy", "Код копирования (в буфер при клике)", '<input id="eCopy" autocomplete="off" spellcheck="false">') +
        '<div class="f" id="eIconL"><span class="icon-field-label">Иконка <span data-current-link-icon></span></span>' + pickHtml(RP.icons.has(l.icon) ? l.icon : "", true, "Иконка ссылки").replace('class="ipick"', 'class="ipick" id="eIcon"') + "</div>" +
        fld("eNote", "Комментарий (в подсказке)", '<textarea id="eNote" rows="2"></textarea>') +
        '<div class="fpair"><label class="sw"><input type="checkbox" id="eFav"' + (l.fav && !l.meet ? " checked" : "") + ">" + I("star", "ui-i fi") + "В избранном</label>" +
        '<label class="sw swh"><input type="checkbox" id="eFavHide"' + (l.favHide !== false ? " checked" : "") + "> Скрыть из раздела</label></div>" +
        '<div class="fpair"><label class="sw"><input type="checkbox" id="eMeet"' + (l.meet ? " checked" : "") + (l.tool ? " disabled" : "") + ">" + I("video", "ui-i fi") + "Встреча — в полосе «Встречи»</label>" +
        '<label class="sw swh"><input type="checkbox" id="eMeetHide"' + (l.meetHide !== false ? " checked" : "") + "> Скрыть из раздела</label></div>" +
        (l.tool ? "" : '<label class="sw"><input type="checkbox" id="eNoCheck"' + (l.check === false ? " checked" : "") + "> Не проверять доступность</label>") +
        '<p class="fe" id="eErr" aria-live="polite"></p>' +
        '<div class="row"><button class="btn" type="button" id="eCancel">Отмена</button><button class="btn pri" type="submit" id="eSave">' + I("check") + "Сохранить</button></div></form>";
      $("#eTitle").value = l.title || ""; if ($("#eUrl")) $("#eUrl").value = l.url || "";
      $("#eCopy").value = l.copy || ""; $("#eNote").value = l.note || "";
      var form = $("#eForm"), icon = RP.icons.has(l.icon) ? l.icon : "";
      var DF = ["eTitle", "eUrl", "eSec", "eEnv", "eSeg", "eCopy", "eNote"], DC = ["eFav", "eFavHide", "eMeet", "eMeetHide", "eNoCheck"];
      // Черновик: значения полей формы до «Сохранить» / «Отмена»
      function keep() {
        var d = { edit: A.edit, v: {}, c: {}, t: [], icon: icon };
        DF.forEach(function (id) { var e = $("#" + id); if (e) { d.v[id] = e.value; if (e.dataset.touched) d.t.push(id); } });
        DC.forEach(function (id) { var e = $("#" + id); if (e) d.c[id] = e.checked; });
        A.draft = d;
      }
      if (A.draft && A.draft.edit === A.edit) {
        var d = A.draft;
        DF.forEach(function (id) { var e = $("#" + id); if (e && d.v[id] != null) e.value = d.v[id]; });
        DC.forEach(function (id) { var e = $("#" + id); if (e && d.c[id] != null) e.checked = d.c[id]; });
        d.t.forEach(function (id) { var e = $("#" + id); if (e) e.dataset.touched = "1"; });
        icon = d.icon;
        $$("[data-icon]", $("#eIcon")).forEach(function (x) { x.setAttribute("aria-pressed", x.dataset.icon === icon ? "true" : "false"); });
      } else A.draft = null;
      function read() {
        var o = { id: cur ? cur.id : "" };
        o.section = $("#eSec").value; o.title = $("#eTitle").value.trim();
        if (l.tool) o.tool = l.tool; else o.url = $("#eUrl").value.trim();
        var env = $("#eEnv").value, seg = $("#eSeg").value, cp = $("#eCopy").value.trim(), nt = $("#eNote").value.trim();
        if (env) o.env = env; if (seg) o.seg = seg; if (cp) o.copy = cp; if (icon) o.icon = icon; if (nt) o.note = nt;
        if ($("#eFav").checked) { o.fav = true; if (!$("#eFavHide").checked) o.favHide = false; }
        if ($("#eMeet").checked) { o.meet = true; if (!$("#eMeetHide").checked) o.meetHide = false; }
        if ($("#eNoCheck") && $("#eNoCheck").checked) o.check = false;
        // Неизвестные поля ссылки сохраняются как были
        if (cur) Object.keys(cur).forEach(function (k) { if (OWN.indexOf(k) < 0) o[k] = cur[k]; });
        if (!o.id) o.id = RP.core.slug(o.title || "link", D.links.map(function (x) { return x.id; }));
        return o;
      }
      // Сборка данных с этой ссылкой (без изменения рабочей копии)
      function draft(o) {
        var d = clone(D), i = cur ? idxOf(cur.id) : -1;
        d.favorites = (d.favorites || []).filter(function (x) { return x !== o.id || o.fav; });
        if (o.fav && d.favorites.indexOf(o.id) < 0) d.favorites.push(o.id);
        if (i >= 0 && d.links[i].section === o.section) { d.links[i] = o; return d; }
        if (i >= 0) d.links.splice(i, 1);
        // новая ссылка или смена раздела — в конец раздела
        var at = -1; d.links.forEach(function (x, j) { if (x.section === o.section) at = j; });
        d.links.splice(at < 0 ? d.links.length : at + 1, 0, o);
        return d;
      }
      function check() {
        var o = read(), fe = RP.core.fieldErrors(o, D), bad = false;
        var current = $('#eIconL [data-current-link-icon]'), shownIcon = S.iconOf(o);
        if(current.dataset.currentLinkIcon!==shownIcon) {
          current.dataset.currentLinkIcon=shownIcon;current.innerHTML=I(shownIcon)+esc(RP.icons.label(shownIcon));
        }
        [["title", "eTitle"], ["url", "eUrl"], ["section", "eSec"]].forEach(function (p) {
          var inp = $("#" + p[1]), msg = $("#" + p[1] + "Err");
          if (!inp || !msg) return;
          var shown = fe[p[0]] && (inp.dataset.touched || p[0] === "section");
          msg.textContent = shown ? fe[p[0]] : "";
          if (fe[p[0]]) inp.setAttribute("aria-invalid", "true"); else inp.removeAttribute("aria-invalid");
          bad = bad || !!fe[p[0]];
        });
        var v = bad ? null : RP.core.validate(draft(o));
        $("#eErr").textContent = v && !v.ok ? v.errors[0] : "";
        $("#eSave").disabled = bad || !!(v && !v.ok);
        return !$("#eSave").disabled && o;
      }
      // ★ и встреча взаимоисключающие; «Скрыть из раздела» активна только при своём флажке
      function pair() {
        $("#eFavHide").disabled = !$("#eFav").checked;
        $("#eMeetHide").disabled = !$("#eMeet").checked;
      }
      form.addEventListener("change", function (e) {
        if (e.target.id === "eFav" && e.target.checked) $("#eMeet").checked = false;
        if (e.target.id === "eMeet" && e.target.checked) $("#eFav").checked = false;
        pair();
      });
      form.addEventListener("input", function (e) { if (e.target.id) e.target.dataset.touched = "1"; check(); keep(); });
      form.addEventListener("change", function (e) { if (e.target.id) e.target.dataset.touched = "1"; check(); keep(); });
      $("#eIcon").addEventListener("click", function (e) {
        var b = e.target.closest("[data-icon]"); if (!b) return;
        icon = b.dataset.icon;
        $$("[data-icon]", this).forEach(function (x) { x.setAttribute("aria-pressed", x.dataset.icon === icon ? "true" : "false"); });
        check(); keep();
      });
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        ["eTitle", "eUrl"].forEach(function (id) { if ($("#" + id)) $("#" + id).dataset.touched = "1"; });
        var o = check(); if (!o) { var bad = $('[aria-invalid="true"]', form); if (bad) bad.focus(); return; }
        A.work = draft(o); A.view = "list"; A.edit = null; A.draft = null;
        commit();
        var f = $('[data-k="o:' + o.id + '"]'); if (f) { f.focus({ preventScroll: true }); f.scrollIntoView({ block: "nearest" }); }
        RP.toast(cur ? "Изменения применены: " + o.title : "Ссылка добавлена: " + o.title, "check");
      });
      function back() { var id = cur && cur.id; A.draft = null; A.view = "list"; A.edit = null; paintBody(); var f = id && $('[data-k="o:' + id + '"]'); if (f) f.focus(); }
      $("#eCancel").addEventListener("click", back); $("#eBack").addEventListener("click", back);
      if (cur) { $("#eTitle").dataset.touched = "1"; if ($("#eUrl")) $("#eUrl").dataset.touched = "1"; }
      pair(); check();
      $("#eTitle").focus();
    }

    // ----- Выгрузка и отмена -----
    function download() {
      init();
      var v = RP.core.validate(W());
      if (!v.ok) { RP.toast("Сначала исправьте ошибки: " + v.errors[0], "alert"); return; }
      var blob = new Blob([RP.core.serializeLinks(W())], { type: "text/javascript;charset=utf-8" });
      var url = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = url; a.download = "links.js"; a.hidden = true;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      RP.toast(catalogServer ? "links.js скачан. Данные сервера не изменены." : "links.js скачан — замените " + linksPath() + " и обновите страницу", "export");
      document.dispatchEvent(new CustomEvent('relief-links-download'));
    }
    function revert() {
      A.work = clone(A.base); A.n = 0; A.view = "list"; A.edit = null; A.secPick = null; A.draft = null;
      apply(false);
      RP.toast("Изменения отменены", "refresh");
    }

    // ----- Вкладка «Скрипты»: реестр adminScripts, загрузка файла, копирование отдельным кликом -----
    function loadScript(entry) {
      return new Promise(function (resolve, reject) {
        var id = entry && entry.id, file = entry && entry.file;
        if (!file) { reject(new Error("У скрипта «" + id + "» не указан файл (file)")); return; }
        if (window.RP_ADMIN && Object.prototype.hasOwnProperty.call(window.RP_ADMIN, id)) delete window.RP_ADMIN[id];   // берём свежую версию файла
        var s = document.createElement("script");
        s.src = file;
        s.onload = function () {
          s.remove();
          var r = window.RP_ADMIN && Object.prototype.hasOwnProperty.call(window.RP_ADMIN, id) ? window.RP_ADMIN[id] : null;
          if (r && typeof r.code === "string") resolve({ title: String(r.title || entry.title || id), code: r.code });
          else reject(new Error("Файл " + file + " загружен, но не задаёт RP_ADMIN[\"" + id + "\"] с полем code"));
        };
        s.onerror = function () { s.remove(); reject(new Error("Не удалось загрузить " + file + " — проверьте, что файл лежит по этому пути рядом с index.html")); };
        document.head.appendChild(s);
      });
    }
    function paintScripts() {
      var box = $("#apScripts"), list = Array.isArray(W().adminScripts) ? W().adminScripts : [];
      if (!list.length) {
        box.innerHTML = '<div class="es">' + I("bundle") + "<b>Скриптов пока нет</b>" +
          "Скрипт — это файл <code>admin/&lt;id&gt;.js</code> рядом с index.html и запись о нём в <code>adminScripts</code> в links.js. " +
          "Формат файла и порядок подключения описаны в <code>admin/README.md</code>.</div>";
        return;
      }
      box.innerHTML = '<p class="ahint">«Загрузить» подключает файл скрипта, «Копировать» — отдельным кликом кладёт его текст в буфер для консоли.</p>' +
        list.map(function (e, i) {
          var st = A.scripts[e.id] || {};
          return '<div class="scr live" data-scr="' + esc(e.id) + '" data-i="' + i + '">' + I("file") +
            '<div class="sct"><b>' + esc(st.title || e.title || e.id) + "</b>" + (e.desc ? "<small>" + esc(e.desc) + "</small>" : "") +
            '<small><code>' + esc(e.file || "") + "</code>" + (st.code != null ? " · " + st.code.length + " " + plural(st.code.length, "символ", "символа", "символов") : "") + "</small>" +
            '<p class="sc-err" role="alert">' + esc(st.err || "") + "</p></div>" +
            (st.code != null
              ? '<button class="btn pri sc-copy" type="button">' + I("copy") + "Копировать</button>"
              : '<button class="btn sc-load" type="button"' + (st.busy ? " disabled" : "") + ">" + I("upload") + (st.busy ? "Загрузка…" : "Загрузить") + "</button>") +
            "</div>";
        }).join("");
      $$(".scr", box).forEach(function (card) {
        var e = list[+card.dataset.i], ld = $(".sc-load", card), cp = $(".sc-copy", card);
        if (ld) ld.addEventListener("click", function () {
          A.scripts[e.id] = { busy: true }; paintScripts();
          loadScript(e).then(function (r) {
            A.scripts[e.id] = { title: r.title, code: r.code }; paintScripts();
            var c = $('.scr[data-i="' + card.dataset.i + '"] .sc-copy'); if (c) c.focus();
          }, function (err) {
            A.scripts[e.id] = { err: err.message }; paintScripts();
            var l2 = $('.scr[data-i="' + card.dataset.i + '"] .sc-load'); if (l2) l2.focus();
          });
        });
        if (cp) cp.addEventListener("click", function () {
          var code = A.scripts[e.id].code, n = code.length;
          RP.copy(code, function (ok) {
            RP.toast(ok ? "Скопировано: " + n + " " + plural(n, "символ", "символа", "символов") : "Не удалось скопировать", ok ? "copy" : "alert");
          });
        });
      });
    }

    RP.admin = { open: openAdmin, loadScript: loadScript, state: A, downloadLinks: download, linksChanged: function () { init(); return !!A.n; },
      hasLinksDraft: function () { return Boolean(A.draft); },
      backupLinks: function (raw) {
        if (!A.work && !loadedLinks) throw Error('Текущий каталог ссылок недоступен.');
        init();
        var next = RP.core.normalize(raw), verdict = RP.core.validate(next);
        if (!verdict.ok) throw Error('links.js: ' + verdict.errors[0]);
        var before = W(), different = !sameLinks(before,next), saved = null;
        if(!catalogServer&&!demoCatalog)try {
          var cached = JSON.parse(localStorage.getItem(linksCacheKey));
          if(cached?.work && RP.core.validate(cached.work).ok && !sameLinks(cached.work,before)) saved = cached.work;
        } catch (_) {}
        return {before, after: next, saved, different, apply: function () {
          if (A.draft) throw Error('Сначала сохраните или отмените черновик ссылки.');
          if (!different && !A.n && !saved) return;
          A.base = clone(next); A.work = clone(next); A.n = 0; A.view = 'list'; A.edit = null; A.secPick = null;
          apply(false);
        }};
      }
    };
  })();

  // ---------- Версия (version.js) и сброс счётчиков открытий ----------
  function paintVersion() {
    var v = window.RP_VERSION, el = $("#ver");
    if (!el || !v || !v.version) return;
    el.textContent = "v" + v.version + (v.date ? " · " + v.date : "");
  }
  // Сброс счётчиков: первый клик «взводит» кнопку на 3 с, второй — сбрасывает; избранное пересобирается сразу
  function bindReset() {
    var b = $("#resetUses"), t = 0;
    b.innerHTML = I("trash");
    function disarm() { clearTimeout(t); b.classList.remove("armed"); b.title = "Сбросить счётчики открытий"; }
    b.addEventListener("click", function () {
      if (!b.classList.contains("armed")) {
        b.classList.add("armed"); b.title = "Нажмите ещё раз — счётчики обнулятся";
        RP.toast("Нажмите ещё раз, чтобы обнулить счётчики", "alert");
        t = setTimeout(disarm, 3000); return;
      }
      disarm();
      if (!writeClicks({})) {
        RP.toast("Не удалось сбросить счётчики", "alert"); return;
      }
      S.clicks = {}; S.uses = {};
      $$(".uc").forEach(function (u) { u.remove(); });
      S.pick = null; syncFav();
      RP.toast("Счётчики открытий сброшены", "check");
    });
  }

  // ---------- Тема: тёмная по умолчанию, светлая «Туман»; rp_theme ----------
  RP.theme = {
    get: function () { return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark"; },
    paint: function () {
      var light = RP.theme.get() === "light", b = $("#theme");
      b.innerHTML = I(light ? "moon" : "sun"); b.setAttribute("aria-label", light ? "Включить тёмную тему" : "Включить светлую тему");
      b.title = b.getAttribute("aria-label");
    },
    set: function (t) {
      document.documentElement.setAttribute("data-theme", t === "light" ? "light" : "dark");
      RP.store.set("rp_theme", t === "light" ? "light" : "dark"); RP.theme.paint();
    },
    toggle: function () { RP.theme.set(RP.theme.get() === "light" ? "dark" : "light"); }
  };

  // ---------- Экран ошибки загрузки links.js ----------
  function fail(title, text, items) {
    var box = $("#rp-error");
    box.innerHTML = '<div class="rp-err-box">' + I("alert") + "<h1>" + esc(title) + "</h1>" + (text ? "<p>" + esc(text) + "</p>" : "") +
      (items && items.length ? "<ul>" + items.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>" : "") +
      "<p>Исправьте файл <code>" + linksPath() + "</code> и обновите страницу.</p></div>";
    box.hidden = false; document.body.classList.add("rp-failed");
  }

  // ---------- Старт ----------
  function boot() {
    RP.icons.inject();
    var D = catalogServer ? catalogServer.get('links') ?? {sections:[],links:[]} : window.RP_LINKS ?? (demoCatalog ? {sections:[],links:[]} : undefined), err = window.RP_LOAD_ERROR;
    if (!D) {
      if (window.RP_LINKS_MISSING) return fail("Не найден " + linksPath(), "Проверьте рабочий файл links.js в папке data/.");
      if (err) {
        // С диска (file://) браузер обычно скрывает текст и строку ошибки чужого файла — «Script error.»
        var known = err.line && err.message && !/^Script error\.?$/i.test(err.message);
        return fail("Ошибка в links.js: синтаксическая ошибка" + (known ? ", строка " + err.line : ""),
          known ? err.message : "Браузер не сообщает строку для файлов, открытых с диска: откройте консоль разработчика (F12) — там указаны строка и причина.");
      }
      return fail("Ошибка в links.js: не задан window.RP_LINKS", "Файл должен начинаться с «window.RP_LINKS = {».");
    }
    D = RP.core.normalize(D);   // старый формат (favoriteSeed) → новый; редактор и выгрузка работают с ним
    var v = RP.core.validate(D);
    v.warnings.forEach(function (w) { console.warn("links.js: " + w); });
    if (!v.ok) {
      v.errors.forEach(function (e) { console.error("links.js: " + e); });
      return fail("Ошибка в links.js: " + v.errors[0], v.errors.length > 1 ? "Всего ошибок: " + v.errors.length : "", v.errors);
    }
    $("#refIc").innerHTML = I("refresh"); $("#sIc").outerHTML = I("search"); $("#clr").innerHTML = I("close"); $("#lock").innerHTML = I("lock");
    $("#gpBtn").innerHTML = I("panel"); $("#gpX").innerHTML = I("close"); $("#gsIc").outerHTML = I("search"); $("#gaIc").outerHTML = I("eye");
    $("#kbdK").textContent = isMac ? "⌘ K" : "Ctrl K";
    buildChips($("#fEnv"), [["", "Все"], ["PROM", "PROM", "--env-prom"], ["PSI", "ПСИ", "--env-psi"], ["IFT", "ИФТ", "--env-ift"], [NONE, "Без отметки"]]);
    buildChips($("#fSeg"), [["", "Все"], ["ALPHA", "Alpha", "--seg-alpha"], ["SIGMA", "Sigma", "--seg-sigma"], [NONE, "Без отметки"]]);
    RP.theme.paint();
    $("#theme").addEventListener("click", RP.theme.toggle);
    paintVersion(); bindReset();
    loadedLinks = D;
    if(!catalogServer&&!demoCatalog)try {
      var cached = JSON.parse(localStorage.getItem(linksCacheKey));
      if(cached && cached.base === RP.core.serializeLinks(D) && RP.core.validate(cached.work).ok && RP.core.serializeLinks(cached.work)!==cached.base) {
        D=cached.work;restoredLinks=true;RP.admin.state.local=true;
      } else if(cached && RP.core.serializeLinks(D) === RP.core.serializeLinks(cached.work)) localStorage.removeItem(linksCacheKey);
    } catch (_) {}
    render(D);
    bindLinks(); bindTip(); bindSearch(); bindLayers(); bindGroups();
    $("#refresh").addEventListener("click", function () { check(); });
    $("#lock").setAttribute("aria-controls", "drawer"); $("#lock").setAttribute("aria-expanded", "false");
    $("#lock").addEventListener("click", function () { RP.admin.open(); });
    var rT = 0; window.addEventListener("resize", function () { clearTimeout(rT); rT = setTimeout(layout, 120); });
    if (window.innerWidth >= 767) $("#q").focus(); else $("#q").placeholder = "Поиск ссылок";
    document.body.dataset.ready = "1";
    // The catalog starts its optional network check when it becomes visible.
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
