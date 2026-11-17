/* Halla BOL language switch: English / Hindi (हिन्दी).
   Translates interface wording only (labels, headings, buttons, notes). Player names, team names and numbers are untouched.
   Works on the rendered page: exact-match strings plus a few number patterns, re-applied whenever the page redraws.
   Hindi wording should be reviewed by a native speaker before publishing. */
(function () {
  const T = {
    // navigation and chrome
    "Rankings": "रैंकिंग", "Player Profile": "खिलाड़ी प्रोफ़ाइल", "How Sure Are We?": "हम कितने निश्चित हैं?", "Pressure vs Normal": "दबाव बनाम सामान्य",
    "Where Pressure Lives": "दबाव कहाँ होता है", "RR Squad Lens": "RR टीम विश्लेषण", "RR Auction Board": "RR नीलामी बोर्ड", "Methodology and Tests": "पद्धति और परीक्षण",
    "RR Internal": "RR आंतरिक", "Dark mode": "डार्क मोड", "Light mode": "लाइट मोड", "Collapse": "छोटा करें", "Chat": "चैट",
    "Cricket Analytics & Pressure Ratings": "क्रिकेट विश्लेषण और दबाव रेटिंग", "Pressure Ratings": "दबाव रेटिंग", "Filters & weights": "फ़िल्टर और भार",
    // sidebar
    "Rankings for": "किसकी रैंकिंग", "Batters": "बल्लेबाज़", "Bowlers": "गेंदबाज़", "Rating weights": "रेटिंग भार",
    "Pressure Performance": "दबाव में प्रदर्शन", "Pressure vs Normal Level": "दबाव बनाम सामान्य स्तर", "Consistency": "निरंतरता",
    "Pressure": "दबाव", "Vs normal": "सामान्य से", "Eligibility": "पात्रता", "Minimum Pressure Balls": "न्यूनतम दबाव गेंदें",
    "Minimum Total Balls": "न्यूनतम कुल गेंदें", "Played In or After": "इस वर्ष या बाद में खेले", "More filters": "और फ़िल्टर",
    "Display": "प्रदर्शन", "Bowling Style": "गेंदबाज़ी शैली", "Minimum Share of Balls in IPL": "IPL में गेंदों का न्यूनतम हिस्सा", "Players in Chart": "चार्ट में खिलाड़ी",
    "↺ Reset to submitted settings": "↺ जमा की गई सेटिंग पर लौटें", "Reset to submitted settings": "जमा की गई सेटिंग पर लौटें",
    // filter bar and KPIs
    "All seasons": "सभी सीज़न", "All competitions": "सभी प्रतियोगिताएँ", "Domestic (IPL)": "घरेलू (IPL)", "International (T20I)": "अंतरराष्ट्रीय (T20I)",
    "All batters": "सभी बल्लेबाज़", "Wicket-keepers": "विकेटकीपर", "Wicket-keeper": "विकेटकीपर", "Pure batters": "विशेषज्ञ बल्लेबाज़",
    "Pure batter": "विशेषज्ञ बल्लेबाज़", "Batting all-rounder": "बल्लेबाज़ी ऑलराउंडर", "Batter type": "बल्लेबाज़ का प्रकार",
    "Both hands": "दोनों हाथ", "Right-handed": "दाएँ हाथ", "Left-handed": "बाएँ हाथ", "Both arms": "दोनों हाथ", "Right-arm": "दायाँ हाथ", "Left-arm": "बायाँ हाथ",
    "Eligible players": "पात्र खिलाड़ी", "Players shown": "दिखाए गए खिलाड़ी", "Same as submitted top 10": "जमा किए गए टॉप 10 से मेल",
    "Pressure balls": "दबाव गेंदें", "no filters on": "कोई फ़िल्टर नहीं", "matches the report": "रिपोर्ट से मेल खाता है",
    "biggest swings in win chance": "जीत की संभावना में सबसे बड़े बदलाव", "Submitted settings": "जमा की गई सेटिंग",
    "· Batters": "· बल्लेबाज़", "· Bowlers": "· गेंदबाज़",
    "See how batters perform when the game gets tight.": "देखें कि मुकाबला कड़ा होने पर बल्लेबाज़ कैसा प्रदर्शन करते हैं।",
    "See how bowlers perform when the game gets tight.": "देखें कि मुकाबला कड़ा होने पर गेंदबाज़ कैसा प्रदर्शन करते हैं।",
    "Search player, or tap the mic and say a name": "खिलाड़ी खोजें, या माइक दबाकर नाम बोलें",
    // rankings tab
    "Chart view": "चार्ट दृश्य", "Leaderboard view": "लीडरबोर्ड दृश्य", "All players": "सभी खिलाड़ी", "Indian players": "भारतीय खिलाड़ी",
    "Overseas players": "विदेशी खिलाड़ी", "Pace and spin": "तेज़ और स्पिन", "Pace": "तेज़", "Spin": "स्पिन", "All phases": "सभी चरण",
    "Full table": "पूरी तालिका", "⤓ Download table (CSV)": "⤓ तालिका डाउनलोड करें (CSV)", "All countries": "सभी देश", "Retention: all players": "रिटेंशन: सभी खिलाड़ी",
    "Player rankings based on the selected weights and filters.": "चुने गए भार और फ़िल्टर के आधार पर खिलाड़ी रैंकिंग।",
    "Open full profile": "पूरी प्रोफ़ाइल देखें", "overall rank": "कुल रैंक", "Pressure rating": "दबाव रेटिंग", "Top-10 share": "टॉप-10 हिस्सा",
    "Strike rate under pressure": "दबाव में स्ट्राइक रेट", "Economy under pressure": "दबाव में इकॉनमी", "of 1,000 resamples": "1,000 पुनर्नमूनों में",
    "Batters under pressure": "दबाव में बल्लेबाज़", "Bowlers under pressure": "दबाव में गेंदबाज़",
    "Top-10 batter": "टॉप-10 बल्लेबाज़", "Top-10 bowler": "टॉप-10 गेंदबाज़", "No IPL 2026 squad": "IPL 2026 टीम में नहीं",
    // profile
    "IPL debut": "IPL डेब्यू", "Rated seasons": "रेट किए गए सीज़न", "Rated matches": "रेट किए गए मैच", "Balls in the IPL": "IPL में गेंदें",
    "IPL career": "IPL करियर", "IPL matches": "IPL मैच", "IPL runs": "IPL रन", "IPL wickets": "IPL विकेट",
    "Close finishes": "करीबी मुकाबले", "Close-finish win %": "करीबी मुकाबलों में जीत %", "Overall win %": "कुल जीत %",
    "Player of the Match": "प्लेयर ऑफ़ द मैच", "Team win rate": "टीम की जीत दर", "All matches": "सभी मैच", "Playoffs": "प्लेऑफ़",
    "Most-played venues": "सबसे ज़्यादा खेले गए मैदान", "IPL seasons": "IPL सीज़न", "Pressure value by season": "सीज़न के अनुसार दबाव मूल्य",
    "Under pressure, by phase": "चरण के अनुसार, दबाव में", "Pressure value": "दबाव मूल्य", "Usual level": "सामान्य स्तर",
    "Pressure vs normal": "दबाव बनाम सामान्य", "Win prob. added": "जोड़ी गई जीत संभावना", "Powerplay": "पावरप्ले", "Middle overs": "बीच के ओवर",
    "Death overs": "डेथ ओवर", "Batting": "बल्लेबाज़ी", "Bowling": "गेंदबाज़ी", "Player": "खिलाड़ी",
    // pressure vs normal tab
    "Who handles pressure best?": "दबाव को सबसे अच्छा कौन संभालता है?", "Normal play": "सामान्य खेल", "Under pressure": "दबाव में",
    "What kind of pressure player are they?": "वे किस तरह के दबाव वाले खिलाड़ी हैं?", "Match-winners": "मैच जिताने वाले",
    "Big but unpredictable": "बड़ा असर, पर अनिश्चित", "Steady, smaller impact": "स्थिर, कम असर", "Find pressure hard": "दबाव में संघर्ष",
    "Make a big difference, and do it often.": "बड़ा फ़र्क डालते हैं, और अक्सर डालते हैं।",
    "Can win a tight game, but not every time.": "करीबी मैच जिता सकते हैं, पर हर बार नहीं।",
    "Rarely let the side down, but make less difference.": "टीम को शायद ही निराश करते हैं, पर असर कम है।",
    "Below average when the game is tight.": "कड़े मुकाबले में औसत से नीचे।", "Show every player on a chart": "सभी खिलाड़ियों को चार्ट पर देखें",
    "● About the same": "● लगभग समान",
    // internal
    "Squad development review": "टीम विकास समीक्षा", "Development plan": "विकास योजना", "Working well": "जो अच्छा चल रहा है",
    "Holding back": "जो पीछे रोक रहा है", "Priority": "प्राथमिकता", "Watch": "नज़र रखें", "Strong": "मज़बूत", "Steady": "स्थिर",
    "Players reviewed": "समीक्षा किए गए खिलाड़ी", "Priority players": "प्राथमिकता वाले खिलाड़ी", "Most common focus": "सबसे आम फ़ोकस",
    "Squad focus areas": "टीम के फ़ोकस क्षेत्र", "Batter": "बल्लेबाज़", "Bowler": "गेंदबाज़", "All-rounder": "ऑलराउंडर", "All-rounders": "ऑलराउंडर",
  };
  const P = [   // patterns with numbers
    [/^Rank (\d+) of (\d+)$/, "रैंक $1 / $2"], [/^Top (\d+) batters$/i, "टॉप $1 बल्लेबाज़"], [/^Top (\d+) bowlers$/i, "टॉप $1 गेंदबाज़"],
    [/^(\d+) batters? in your filters$/i, "आपके फ़िल्टर में $1 बल्लेबाज़"], [/^(\d+) bowlers? in your filters$/i, "आपके फ़िल्टर में $1 गेंदबाज़"],
    [/^Search results: (\d+) batters?$/i, "खोज परिणाम: $1 बल्लेबाज़"], [/^Search results: (\d+) bowlers?$/i, "खोज परिणाम: $1 गेंदबाज़"],
    [/^Search result$/, "खोज परिणाम"], [/^Numbers are each player's overall rank among all eligible players\.$/, "संख्या हर खिलाड़ी की सभी योग्य खिलाड़ियों में कुल रैंक है।"],
    [/^(\d+) batters$/, "$1 बल्लेबाज़"], [/^(\d+) bowlers$/, "$1 गेंदबाज़"], [/^(\d+) wickets$/, "$1 विकेट"],
    [/^([\d.]+) normally$/, "सामान्य रूप से $1"], [/^▲ Better by ([\d.]+)$/, "▲ $1 बेहतर"], [/^▼ Worse by ([\d.]+)$/, "▼ $1 कमज़ोर"],
    [/^Our top (\d+): better or worse when it matters\?$/, "हमारे टॉप $1: अहम पल में बेहतर या कमज़ोर?"], [/^\+(\d+) more$/, "+$1 और"],
    [/^(\d+)\+ pressure balls · since (\d+)$/, "$1+ दबाव गेंदें · $2 से"],
    [/^Best in the powerplay$/, "पावरप्ले में सर्वश्रेष्ठ"], [/^Best in the middle$/, "बीच के ओवरों में सर्वश्रेष्ठ"], [/^Best in the death$/, "डेथ ओवरों में सर्वश्रेष्ठ"],
  ];
  const ATTR = ["placeholder", "aria-label", "title"];
  const orig = new WeakMap(), origAttr = new WeakMap();
  let lang = "en";
  try { lang = localStorage.getItem("hb_lang") === "hi" ? "hi" : "en"; } catch (e) { /* storage blocked */ }
  const tr = (s) => {
    const k = s.trim(); if (!k) return null;
    if (T[k]) return s.replace(k, T[k]);
    for (const [re, rep] of P) if (re.test(k)) return s.replace(k, k.replace(re, rep));
    return null;
  };
  const skip = (n) => n.parentElement && n.parentElement.closest("script, style, .pname, .plink, .irow-main b, h4.no-tr, #search");
  function apply(root) {
    if (lang !== "hi") return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (skip(n)) continue;
      const t = tr(n.nodeValue); if (t !== null && t !== n.nodeValue) { if (!orig.has(n)) orig.set(n, n.nodeValue); n.nodeValue = t; }
    }
    (root.querySelectorAll ? root.querySelectorAll("[placeholder],[aria-label],[title]") : []).forEach((el) => ATTR.forEach((a) => {
      const v = el.getAttribute(a); if (!v) return; const t = tr(v);
      if (t !== null && t !== v) { const m = origAttr.get(el) || {}; if (!(a in m)) m[a] = v; origAttr.set(el, m); el.setAttribute(a, t); }
    }));
  }
  function restore() {
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) if (orig.has(n)) { n.nodeValue = orig.get(n); orig.delete(n); }
    document.querySelectorAll("[placeholder],[aria-label],[title]").forEach((el) => { const m = origAttr.get(el); if (m) { Object.entries(m).forEach(([a, v]) => el.setAttribute(a, v)); origAttr.delete(el); } });
  }
  let busy = false;
  const mo = new MutationObserver((muts) => {
    if (lang !== "hi" || busy) return;
    busy = true;
    for (const m of muts) { if (m.type === "characterData") apply(m.target.parentNode || document.body); m.addedNodes.forEach((n) => apply(n.nodeType === 1 ? n : n.parentNode || document.body)); }
    busy = false;
  });
  function set(l) {
    lang = l;
    try { localStorage.setItem("hb_lang", l); } catch (e) { /* storage blocked: applies for this visit */ }
    document.documentElement.lang = l === "hi" ? "hi" : "en";
    document.querySelectorAll("#lang button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.lang === l)));
    if (l === "hi") apply(document.body); else restore();
  }
  window.addEventListener("DOMContentLoaded", () => {
    mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    document.querySelectorAll("#lang button").forEach((b) => b.addEventListener("click", () => set(b.dataset.lang)));
    set(lang);
  });
})();
