import { describe, it, expect, beforeEach } from 'vitest';
import {
  loadOfflineState,
  offlineAddExpense,
  offlineOpenShift,
  offlineRecordSale,
  offlineSaveCustomer,
  offlineSaveProduct,
  offlineSaveSettings,
  offlineTimeIn,
  resetOfflineState,
  saveOfflineState,
  enqueueOutboxMutation,
  getOutboxQueue,
} from './offlineStore';
import {
  combineBackupData,
  cleanupLocalDuplicates,
  clearBackupHistory,
  createSafetySnapshot,
  exportLocalBackupJson,
  formatLocalDateStamp,
  getBackupHistory,
  getBackupMeta,
  getSafetySnapshots,
  hasSafetySnapshot,
  replaceBackupData,
  resetBackupSyncStorage,
  restoreSafetySnapshot,
  scanLocalDuplicates,
  validateBackupJson,
} from './backupSync';

describe('Local-First Data Backup & Device Sync (backupSync)', () => {
  beforeEach(() => {
    resetOfflineState();
    resetBackupSyncStorage();
  });

  it('exports dated backup JSON, records last backup timestamp, and logs Downloaded entry', () => {
    offlineSaveCustomer({ name: 'Alex Cruz', isMember: true, memberCardNo: 'SC-100' });
    offlineRecordSale({
      staffName: 'Front Desk',
      customerName: 'Alex Cruz',
      isMember: true,
      lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
      payments: [{ method: 'cash', amount: 60, tendered: 100 }],
      timeOutIso: '2026-11-28T10:00:00.000Z',
    });

    const fixedDate = new Date(2026, 10, 28, 21, 30, 0);
    const res = exportLocalBackupJson({ triggerDownload: false, now: fixedDate });

    expect(res.fileName).toBe(`study-corner-backup-${formatLocalDateStamp(fixedDate)}.json`);
    expect(res.fileName).toBe('study-corner-backup-2026-11-28.json');
    expect(res.envelope.app).toBe('study-corner-pos');
    expect(res.envelope.schemaVersion).toBe(2);
    expect(res.counts.sales).toBe(1);
    expect(res.counts.customers).toBe(1);
    expect(res.counts.products).toBe(15);

    const meta = getBackupMeta();
    expect(meta.lastBackupAt).toBe(fixedDate.toISOString());
    expect(meta.lastBackupFileName).toBe('study-corner-backup-2026-11-28.json');

    const history = getBackupHistory();
    expect(history.length).toBe(1);
    expect(history[0].action).toBe('downloaded');
    expect(history[0].fileName).toBe('study-corner-backup-2026-11-28.json');
    expect(history[0].summary).toContain('1 sale');
    expect(history[0].summary).toContain('1 customer');
  });

  it('validates v2 and legacy backup formats and rejects invalid files', () => {
    expect(() => validateBackupJson('')).toThrow();
    expect(() => validateBackupJson('{bad-json')).toThrow(/not valid JSON/i);
    expect(() => validateBackupJson('{"hello":"world"}')).toThrow(/missing shop settings/i);
    expect(() =>
      validateBackupJson(
        JSON.stringify({
          settings: { shopName: 'Study Corner', tiers: [], plans: [] },
          products: [],
          sales: ['bad-item'],
        })
      )
    ).toThrow(/sales/i);

    // Legacy export format { state, outbox, exportedAt }
    const state = loadOfflineState();
    const legacyJson = JSON.stringify({
      state,
      outbox: [],
      exportedAt: '2026-11-27T08:00:00.000Z',
    });
    const validated = validateBackupJson(legacyJson, 'StudyCorner_LocalBackup_2026-11-27.json');
    expect(validated.fileName).toBe('StudyCorner_LocalBackup_2026-11-27.json');
    expect(validated.counts.products).toBe(15);
    expect(validated.previewCombine.totalAdded).toBe(0);
    expect(validated.previewCombine.totalSkipped).toBe(15);
  });

  it('combines imported data skipping duplicate IDs, saves automatic safety copy, and logs counts', () => {
    // Prepare Device B backup payload
    const custB1 = offlineSaveCustomer({ name: 'Shared Customer', isMember: false });
    const custB2 = offlineSaveCustomer({ name: 'Device B Only', isMember: true, memberCardNo: 'SC-202' });
    offlineRecordSale({
      staffName: 'Staff B',
      customerName: custB1.name,
      isMember: false,
      lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
      payments: [{ method: 'cash', amount: 60, tendered: 60 }],
      timeOutIso: '2026-11-28T09:00:00.000Z',
    });
    offlineRecordSale({
      staffName: 'Staff B',
      customerName: custB2.name,
      isMember: true,
      lines: [{ type: 'food', item: 'Spanish Latte', qty: 1, unitPrice: 95, amount: 95 }],
      payments: [{ method: 'qrph', amount: 95, refNo: 'QR-2' }],
      timeOutIso: '2026-11-28T11:00:00.000Z',
    });
    offlineAddExpense({
      category: 'Supplies',
      amount: 200,
      method: 'cash',
      note: 'Cups',
      staffName: 'Staff B',
      createdAt: '2026-11-28T10:30:00.000Z',
    });
    offlineOpenShift('Staff B', 1000, '2026-11-28T08:00:00.000Z');
    offlineSaveProduct({ name: 'Device B Special', category: 'iced_coffee', price: 110 });
    offlineSaveSettings({ membershipCardPrice: 150 }); // Should NOT overwrite Device A settings in combine
    enqueueOutboxMutation('/api/expenses', 'POST', { amount: 200 });

    const deviceBExport = exportLocalBackupJson({ triggerDownload: false });
    const deviceBJson = JSON.stringify(deviceBExport.envelope);

    // Reset to Device A state
    resetOfflineState();
    resetBackupSyncStorage();

    // Device A has overlapping ID 1 for customer & sale (plus its own settings)
    offlineSaveCustomer({ name: 'Device A Customer 1', isMember: false });
    offlineRecordSale({
      staffName: 'Staff A',
      customerName: 'Device A Customer 1',
      isMember: false,
      lines: [{ type: 'food', item: 'Iced Latte', qty: 1, unitPrice: 80, amount: 80 }],
      payments: [{ method: 'cash', amount: 80, tendered: 100 }],
      timeOutIso: '2026-11-28T08:30:00.000Z',
    });
    offlineTimeIn({
      customerName: 'Active Desk A',
      timeInIso: '2026-11-28T09:30:00.000Z',
      allowOutsideHours: true,
    });

    const validated = validateBackupJson(deviceBJson, 'device-b-backup.json');
    // Distinct records that happened to share id=1 on separate devices are BOTH preserved (reassigned fresh IDs),
    // while the 15 matching default menu products are skipped.
    expect(validated.previewCombine.addedCounts).toEqual({
      sales: 2,
      customers: 2,
      planSubs: 0,
      visits: 0,
      expenses: 1,
      shifts: 1,
      products: 1,
    });
    expect(validated.previewCombine.totalAdded).toBe(7);
    expect(validated.previewCombine.totalSkipped).toBe(15);

    const result = combineBackupData(validated);
    expect(result.mode).toBe('combine');
    expect(result.totalAdded).toBe(7);
    expect(result.totalSkipped).toBe(15);
    expect(result.safetySnapshot.reason).toBe('Before combine');

    const current = loadOfflineState();
    expect(current.settings.membershipCardPrice).toBe(100); // preserved Device A setting
    expect(current.products.length).toBe(16);
    expect(current.customers.length).toBe(3);
    expect(current.sales.length).toBe(3);
    expect(current.expenses.length).toBe(1);
    expect(current.shifts.length).toBe(1);
    expect(current.visits.length).toBe(1);
    // Materialized state does not re-queue imported outbox mutations
    expect(getOutboxQueue().length).toBe(0);
    // Unique receipt numbers assigned across colliding sales
    expect(new Set(current.sales.map((s) => s.receiptNo)).size).toBe(3);

    // Re-importing the exact same backup again skips ALL records (0 new items added)
    const secondCheck = validateBackupJson(deviceBJson, 'device-b-backup.json');
    expect(secondCheck.previewCombine.totalAdded).toBe(0);
    expect(secondCheck.previewCombine.totalSkipped).toBe(22);
    const secondCombine = combineBackupData(secondCheck);
    expect(secondCombine.totalAdded).toBe(0);
    expect(loadOfflineState().sales.length).toBe(3);

    const history = getBackupHistory();
    expect(history[0].action).toBe('combined');
    expect(history[0].summary).toContain('No new items added');
    expect(history[2].action).toBe('combined');
    expect(history[2].summary).toContain('Added 7 new items');
    expect(history[3].action).toBe('safety_copy');
    expect(history[3].summary).toContain('Before combine');
    expect(hasSafetySnapshot(history[3].snapshotId!)).toBe(true);
  });

  it('replaces all local data after saving a safety copy, and restores the safety copy cleanly', () => {
    offlineSaveCustomer({ name: 'Original Customer', isMember: true, memberCardNo: 'SC-ORIG' });
    offlineRecordSale({
      staffName: 'Staff A',
      customerName: 'Original Customer',
      isMember: true,
      lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
      payments: [{ method: 'cash', amount: 60, tendered: 60 }],
      timeOutIso: '2026-11-28T10:00:00.000Z',
    });

    // Build an import snapshot from another device with different settings and data
    const otherState = {
      ...loadOfflineState(),
      settings: { ...loadOfflineState().settings, membershipCardPrice: 250 },
      customers: [],
      sales: [],
      expenses: [],
      visits: [],
      planSubs: [],
      shifts: [],
    };
    const importText = JSON.stringify({
      app: 'study-corner-pos',
      schemaVersion: 2,
      exportedAt: '2026-11-28T12:00:00.000Z',
      state: otherState,
      outbox: [],
    });
    const validated = validateBackupJson(importText, 'other-device.json');
    const replaced = replaceBackupData(validated);

    expect(replaced.mode).toBe('replace');
    expect(loadOfflineState().customers.length).toBe(0);
    expect(loadOfflineState().sales.length).toBe(0);
    expect(loadOfflineState().settings.membershipCardPrice).toBe(250);

    const historyAfterReplace = getBackupHistory();
    expect(historyAfterReplace[0].action).toBe('replaced');
    expect(historyAfterReplace[1].action).toBe('safety_copy');
    expect(historyAfterReplace[1].summary).toContain('Before replace');

    // Recover using the automatic safety copy
    const restored = restoreSafetySnapshot(replaced.safetySnapshot.id);
    expect(restored.mode).toBe('restore_safety');
    expect(loadOfflineState().customers.length).toBe(1);
    expect(loadOfflineState().customers[0].name).toBe('Original Customer');
    expect(loadOfflineState().sales.length).toBe(1);
    expect(loadOfflineState().settings.membershipCardPrice).toBe(100);

    const historyAfterRestore = getBackupHistory();
    expect(historyAfterRestore[0].action).toBe('restored_safety');
    expect(historyAfterRestore[1].action).toBe('safety_copy');
    expect(historyAfterRestore[1].summary).toContain('Before restoring safety copy');
  });

  it('caps stored safety snapshots at 3 while retaining all backup history entries', () => {
    const base = loadOfflineState();
    saveOfflineState(base);

    createSafetySnapshot('Before combine', new Date(2026, 10, 28, 10, 0, 0));
    createSafetySnapshot('Before combine', new Date(2026, 10, 28, 10, 1, 0));
    createSafetySnapshot('Before replace', new Date(2026, 10, 28, 10, 2, 0));
    createSafetySnapshot('Before replace', new Date(2026, 10, 28, 10, 3, 0));

    expect(getSafetySnapshots().length).toBe(3);
    expect(getBackupHistory().length).toBe(4);
  });

  it('prevents outbox replay duplicates on export, combine, and replace', () => {
    offlineRecordSale({
      staffName: 'Front Desk',
      customerName: 'Queued Sale',
      isMember: false,
      lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
      payments: [{ method: 'cash', amount: 60, tendered: 100 }],
      timeOutIso: '2026-11-28T10:00:00.000Z',
    });
    enqueueOutboxMutation('/api/sales', 'POST', { customerName: 'Queued Sale' });
    expect(getOutboxQueue().length).toBe(1);

    // Export never includes outbox mutations alongside materialized state
    const exported = exportLocalBackupJson({ triggerDownload: false });
    expect(exported.envelope.outbox.length).toBe(0);

    // Importing a legacy backup that contained populated outbox mutations never copies them into outbox
    const legacyWithOutbox = JSON.stringify({
      state: exported.envelope.state,
      outbox: [{ id: 'mut_legacy_1', createdAt: '2026-11-28T10:00:00.000Z', endpoint: '/api/sales', method: 'POST', body: {} }],
      exportedAt: '2026-11-28T10:00:00.000Z',
    });
    const validatedLegacy = validateBackupJson(legacyWithOutbox, 'legacy-outbox.json');
    expect(validatedLegacy.outbox.length).toBe(0);

    combineBackupData(validatedLegacy);
    expect(getOutboxQueue().length).toBe(1); // only existing local outbox stays; legacy outbox ignored

    replaceBackupData(validatedLegacy);
    expect(getOutboxQueue().length).toBe(0); // replace clears stale outbox mutations
  });

  it('skips cross-device duplicates even with different IDs and timezone formatting', () => {
    const stateA = loadOfflineState();
    stateA.customers = [
      { id: 10, name: 'Ana Reyes', memberCardNo: 'SC-777', isMember: 1, phone: '09171112222', createdAt: '2026-11-28T08:00:00.000Z' },
    ];
    stateA.planSubs = [
      { id: 10, customerId: 10, customerName: 'Ana Reyes', planType: 'weekly', startDate: '2026-11-28', endDate: '2026-12-04', price: 800, isMember: 1, active: 1 },
    ];
    stateA.visits = [
      { id: 10, customerId: 10, customerName: 'Ana Reyes', memberCardNo: 'SC-777', isMember: 1, planSubId: 10, timeIn: '2026-11-28T08:05:00.000Z', timeOut: '2026-11-28T10:05:00.000Z', status: 'checked_out', notes: null, foodItems: [] },
    ];
    stateA.sales = [
      {
        id: 10,
        receiptNo: 'SC-20261128-00010',
        createdAt: '2026-11-28T10:05:00.000Z',
        staffName: 'Staff A',
        customerName: 'Ana Reyes',
        isMember: 1,
        minutesStayed: 120,
        subtotal: 60,
        discount: 0,
        total: 60,
        status: 'paid',
        lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
        payments: [{ method: 'cash', amount: 60, tendered: 100 }],
      },
    ];
    stateA.expenses = [
      { id: 10, createdAt: '2026-11-28T11:00:00.000Z', category: 'Supplies', amount: 150, method: 'cash', note: 'Ice', staffName: 'Staff A' },
    ];
    stateA.shifts = [
      { id: 10, openedAt: '2026-11-28T08:00:00.000Z', closedAt: null, openedBy: 'Staff A', closedBy: null, openingCash: 1000, countedCash: null, expectedCash: null, notes: null },
    ];
    saveOfflineState(stateA);

    // Device B exported the exact same records with completely different IDs and +08:00 timezone timestamps (and 1s clock drift on sale)
    const stateB = {
      ...loadOfflineState(),
      customers: [
        { id: 99, name: '  ana reyes ', memberCardNo: 'SC-777', isMember: 1, phone: null, createdAt: '2026-11-28T16:00:00.000+08:00' },
      ],
      planSubs: [
        { id: 99, customerId: 99, customerName: 'Ana Reyes', planType: 'weekly', startDate: '2026-11-28', endDate: '2026-12-04', price: 800, isMember: 1, active: 1 },
      ],
      visits: [
        { id: 99, customerId: 99, customerName: 'Ana Reyes', memberCardNo: 'SC-777', isMember: 1, planSubId: 99, timeIn: '2026-11-28T16:05:00.000+08:00', timeOut: '2026-11-28T18:05:00.000+08:00', status: 'checked_out', notes: null, foodItems: [] },
      ],
      sales: [
        {
          id: 99,
          receiptNo: 'SC-20261128-00099',
          createdAt: '2026-11-28T18:05:01.000+08:00', // equivalent to 10:05:01Z (1s drift)
          staffName: 'Staff A',
          customerName: 'Ana Reyes',
          isMember: 1,
          minutesStayed: 120,
          subtotal: 60,
          discount: 0,
          total: 60,
          status: 'paid',
          lines: [{ type: 'food', item: 'Americano', qty: 1, unitPrice: 60, amount: 60 }],
          payments: [{ method: 'cash', amount: 60, tendered: 100 }],
        },
      ],
      expenses: [
        { id: 99, createdAt: '2026-11-28T19:00:01.000+08:00', category: 'Supplies', amount: 150, method: 'cash', note: 'Ice', staffName: 'Staff A' },
      ],
      shifts: [
        { id: 99, openedAt: '2026-11-28T16:00:00.000+08:00', closedAt: null, openedBy: 'Staff A', closedBy: null, openingCash: 1000, countedCash: null, expectedCash: null, notes: null },
      ],
    };

    const validated = validateBackupJson(JSON.stringify({ app: 'study-corner-pos', schemaVersion: 2, exportedAt: '2026-11-28T12:00:00.000Z', state: stateB }), 'device-b-timezone.json');
    expect(validated.previewCombine.totalAdded).toBe(0);
    expect(validated.previewCombine.totalSkipped).toBe(21); // 15 products + 6 records

    const combined = combineBackupData(validated);
    expect(combined.totalAdded).toBe(0);
    expect(loadOfflineState().sales.length).toBe(1);
    expect(loadOfflineState().customers.length).toBe(1);
    expect(loadOfflineState().visits.length).toBe(1);
  });

  it('scans and cleans up existing duplicate records while saving a safety copy', () => {
    const state = loadOfflineState();
    state.products.push({ id: 99, name: 'Americano', category: 'iced_coffee', price: 60, active: 1 });
    state.customers = [
      { id: 1, name: 'Juan Cruz', memberCardNo: null, isMember: 0, phone: null, createdAt: '2026-11-28T08:00:00.000Z' },
      { id: 2, name: 'Juan Cruz', memberCardNo: null, isMember: 0, phone: null, createdAt: '2026-11-28T08:00:01.000Z' },
    ];
    state.sales = [
      {
        id: 1,
        receiptNo: 'SC-20261128-00001',
        createdAt: '2026-11-28T09:00:00.000Z',
        staffName: 'Front Desk',
        customerName: 'Juan Cruz',
        isMember: 0,
        minutesStayed: 60,
        subtotal: 80,
        discount: 0,
        total: 80,
        status: 'paid',
        lines: [{ type: 'time', item: 'Study Time - 1-2 hours (Non-Member)', qty: 1, unitPrice: 80, amount: 80 }],
        payments: [{ method: 'cash', amount: 80, tendered: 100 }],
      },
      {
        id: 2,
        receiptNo: 'SC-20261128-00002',
        createdAt: '2026-11-28T09:00:01.000Z', // 1s drift duplicate from outbox replay
        staffName: 'Front Desk',
        customerName: 'Juan Cruz',
        isMember: 0,
        minutesStayed: 60,
        subtotal: 80,
        discount: 0,
        total: 80,
        status: 'paid',
        lines: [{ type: 'time', item: 'Study Time - 1-2 hours (Non-Member)', qty: 1, unitPrice: 80, amount: 80 }],
        payments: [{ method: 'cash', amount: 80, tendered: 100 }],
      },
      {
        id: 3,
        receiptNo: 'SC-20261128-00003',
        createdAt: '2026-11-28T10:00:00.000Z',
        staffName: 'Front Desk',
        customerName: 'Other Student',
        isMember: 0,
        minutesStayed: 60,
        subtotal: 80,
        discount: 0,
        total: 80,
        status: 'paid',
        lines: [{ type: 'time', item: 'Study Time - 1-2 hours (Non-Member)', qty: 1, unitPrice: 80, amount: 80 }],
        payments: [{ method: 'cash', amount: 80, tendered: 100 }],
      },
    ];
    saveOfflineState(state);

    const scan = scanLocalDuplicates();
    expect(scan.totalDuplicates).toBe(3);
    expect(scan.duplicateCounts.products).toBe(1);
    expect(scan.duplicateCounts.customers).toBe(1);
    expect(scan.duplicateCounts.sales).toBe(1);

    const cleanup = cleanupLocalDuplicates();
    expect(cleanup.mode).toBe('cleanup_duplicates');
    expect(cleanup.totalRemoved).toBe(3);
    expect(cleanup.safetySnapshot.reason).toBe('Before duplicate cleanup');

    const after = loadOfflineState();
    expect(after.products.length).toBe(15);
    expect(after.customers.length).toBe(1);
    expect(after.sales.length).toBe(2);
    expect(scanLocalDuplicates().totalDuplicates).toBe(0);

    const history = getBackupHistory();
    expect(history[0].action).toBe('cleaned_duplicates');
    expect(history[0].summary).toContain('Removed 3 duplicate items');
    expect(history[1].action).toBe('safety_copy');
    expect(history[1].summary).toContain('Before duplicate cleanup');

    // Safety copy can still restore the pre-cleanup state if needed
    restoreSafetySnapshot(cleanup.safetySnapshot.id);
    expect(loadOfflineState().sales.length).toBe(3);
  });

  it('clears backup history, safety snapshots, and last backup timestamp without removing POS data', () => {
    offlineSaveCustomer({ name: 'Keep Me', isMember: true, memberCardNo: 'SC-KEEP' });
    exportLocalBackupJson({ triggerDownload: false });
    createSafetySnapshot('Before replace');

    expect(getBackupMeta().lastBackupAt).not.toBeNull();
    expect(getBackupHistory().length).toBe(2);
    expect(getSafetySnapshots().length).toBe(1);

    clearBackupHistory();

    expect(getBackupMeta().lastBackupAt).toBeNull();
    expect(getBackupMeta().lastBackupFileName).toBeNull();
    expect(getBackupHistory().length).toBe(0);
    expect(getSafetySnapshots().length).toBe(0);
    expect(loadOfflineState().customers.length).toBe(1);
    expect(loadOfflineState().customers[0].name).toBe('Keep Me');
  });
});
