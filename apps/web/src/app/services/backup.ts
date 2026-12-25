import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import {
  AccountGroup,
  FinancialAccount,
  Transaction,
  STORAGE_KEYS,
} from '@keep-accounts-app/domain';

export interface ImportRecord {
  id: string;
  timestamp: string;
  fileName: string;
  fileSize: number; // in bytes
  groupsCount: number;
  transactionsCount: number;
  status: 'success' | 'failed';
  errorMessage?: string;
}

// 1. Platform Detection logic
export const isNativePlatform = (): boolean => {
  return Capacitor.isNativePlatform();
};

// 2. Base64 helper for zip handling
export const uint8ArrayToBase64 = (uint8Array: Uint8Array): string => {
  let binary = '';
  const len = uint8Array.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(uint8Array[i]);
  }
  return window.btoa(binary);
};

export const base64ToUint8Array = (base64: string): Uint8Array => {
  const binaryString = window.atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
};

// 3. Zip compression and decompression utility
export interface BackupData {
  keep_accounts_groups: AccountGroup[];
  keep_accounts_transactions: Transaction[];
  keep_accounts_financial_accounts?: FinancialAccount[];
}

export const compressBackup = (data: BackupData): Uint8Array => {
  const jsonStr = JSON.stringify(data);
  const jsonBytes = strToU8(jsonStr);
  return zipSync({
    'backup_data.json': jsonBytes
  });
};

// Import limits guard against zip bombs / memory exhaustion from a
// malicious or corrupted backup file.
export const MAX_BACKUP_ZIP_BYTES = 10 * 1024 * 1024;
export const MAX_BACKUP_JSON_BYTES = 20 * 1024 * 1024;

export const decompressBackup = (zipBytes: Uint8Array): BackupData => {
  if (zipBytes.byteLength > MAX_BACKUP_ZIP_BYTES) {
    throw new Error('Invalid backup archive: file is too large.');
  }
  const unzipped = unzipSync(zipBytes, {
    filter: (file) =>
      file.name === 'backup_data.json' &&
      file.originalSize <= MAX_BACKUP_JSON_BYTES,
  });
  const jsonBytes = unzipped['backup_data.json'];
  if (!jsonBytes) {
    throw new Error('Invalid backup archive: backup_data.json was not found or is too large.');
  }
  if (jsonBytes.byteLength > MAX_BACKUP_JSON_BYTES) {
    throw new Error('Invalid backup archive: backup_data.json is too large.');
  }
  const jsonStr = strFromU8(jsonBytes);
  const parsed: unknown = JSON.parse(jsonStr);

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    !Array.isArray((parsed as BackupData).keep_accounts_groups) ||
    !Array.isArray((parsed as BackupData).keep_accounts_transactions) ||
    ((parsed as BackupData).keep_accounts_financial_accounts !== undefined &&
      !Array.isArray((parsed as BackupData).keep_accounts_financial_accounts))
  ) {
    throw new Error('Invalid backup_data.json: required keys keep_accounts_groups and keep_accounts_transactions must be arrays.');
  }
  return parsed as BackupData;
};

// 4. Import History Logging helpers
export const getImportHistory = (): ImportRecord[] => {
  try {
    const history = localStorage.getItem(STORAGE_KEYS.SYSTEM.IMPORT_HISTORY);
    const parsed: unknown = history ? JSON.parse(history) : [];
    return Array.isArray(parsed) ? (parsed as ImportRecord[]) : [];
  } catch {
    return [];
  }
};

export const logImport = (
  fileName: string,
  fileSize: number,
  groupsCount: number,
  transactionsCount: number,
  status: 'success' | 'failed',
  errorMessage?: string
): ImportRecord => {
  const history = getImportHistory();
  const newEntry: ImportRecord = {
    id: Math.random().toString(36).substring(2, 9),
    timestamp: new Date().toISOString(),
    fileName,
    fileSize,
    groupsCount,
    transactionsCount,
    status,
    errorMessage,
  };
  history.unshift(newEntry);
  localStorage.setItem(STORAGE_KEYS.SYSTEM.IMPORT_HISTORY, JSON.stringify(history));
  return newEntry;
};

// 5. Native background file saving & Sharing logic
export const exportBackupNative = async (data: BackupData): Promise<string> => {
  const zipped = compressBackup(data);
  const base64Data = uint8ArrayToBase64(zipped);
  const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const fileName = `backup_${dateStr}.zip`;

  // Write file to native documents
  const writeResult = await Filesystem.writeFile({
    path: fileName,
    data: base64Data,
    directory: Directory.Documents,
  });

  // Share the written file
  await Share.share({
    title: '記帳本資料備份',
    url: writeResult.uri,
    dialogTitle: '儲存或分享您的備份檔案',
  });

  return writeResult.uri;
};

export const autoBackupNative = async (data: BackupData): Promise<void> => {
  const zipped = compressBackup(data);
  const base64Data = uint8ArrayToBase64(zipped);
  
  await Filesystem.writeFile({
    path: 'keep_accounts_backup.zip',
    data: base64Data,
    directory: Directory.Documents,
  });
};

export const restoreFromAutoBackupNative = async (): Promise<BackupData> => {
  const file = await Filesystem.readFile({
    path: 'keep_accounts_backup.zip',
    directory: Directory.Documents,
  });
  
  const base64 = typeof file.data === 'string' ? file.data : '';
  if (!base64) {
    throw new Error('Backup file is empty.');
  }
  const zipBytes = base64ToUint8Array(base64);
  return decompressBackup(zipBytes);
};

export const hasAutoBackupNativeFile = async (): Promise<boolean> => {
  try {
    await Filesystem.stat({
      path: 'keep_accounts_backup.zip',
      directory: Directory.Documents,
    });
    return true;
  } catch {
    return false;
  }
};
