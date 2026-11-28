'use strict';
// Zovo Pro config for JVM jstat GC Viewer.
module.exports = {
  "gumroad_pro": "",
  "gumroad_pro_url": "",
  "gumroad_team": "",
  "pro_extensions": 22,
  "card_buy_url": "https://license.zovo.one/buy/zovo-pro",
  "listing": "jstat",
  "pro_info": {
    "triesKey": "zovoJstatGc.proTrial",
    "tools": [
      {
        "id": "auditJstatGc",
        "title": "Audit jstat GC report",
        "line": "Generates a Markdown Full GC spike, Old Gen saturation, Metaspace pressure and pause latency audit for one jstat dump or a folder."
      },
      {
        "id": "diffJstatGc",
        "title": "Compare two jstat GC dumps",
        "line": "Compares two jstat GC dumps in Markdown to measure before and after heap tuning deltas."
      },
      {
        "id": "exportJstatInventory",
        "title": "Export jstat GC inventory",
        "line": "Writes Markdown and CSV sample, cause and finding inventories locally without overwriting existing files."
      }
    ]
  }
};
