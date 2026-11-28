'use strict';
module.exports = {
  prefix: 'zovoJstatGc',
  triesKey: 'zovoJstatGc.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditJstatGc', title: 'Audit jstat GC report', command: 'zovoJstatGc.auditJstatGc' },
    { id: 'diffJstatGc', title: 'Compare two jstat GC dumps', command: 'zovoJstatGc.diffJstatGc' },
    { id: 'exportJstatInventory', title: 'Export jstat GC inventory', command: 'zovoJstatGc.exportJstatInventory' },
  ],
};
