import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SEED_DIALECTS, SEED_MAPPINGS } from '../src/data/seedDialects.js';
import type { DialectProfile, DialectTermMapping } from '../src/types/vanicare.js';

interface DialectDataset {
  dialects: DialectProfile[];
  mappings: DialectTermMapping[];
}

const DATA_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'vanicare-data')
  : path.resolve(process.cwd(), 'data');
const DATA_FILE = path.join(DATA_DIR, 'runtime-dialects.json');

function createInitialData(): DialectDataset {
  return {
    dialects: structuredClone(SEED_DIALECTS),
    mappings: structuredClone(SEED_MAPPINGS),
  };
}

export function loadDataset(): DialectDataset {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<DialectDataset>;
      if (Array.isArray(parsed.dialects) && Array.isArray(parsed.mappings)) {
        return {
          dialects: parsed.dialects,
          mappings: parsed.mappings,
        };
      }
    }
  } catch (err) {
    console.warn('[store] Failed to read runtime dataset, falling back to seed:', err);
  }
  return createInitialData();
}

export function saveDataset(dataset: DialectDataset): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(DATA_FILE, JSON.stringify(dataset, null, 2), 'utf-8');
  } catch (err) {
    console.warn('[store] Could not persist runtime dataset to disk:', err);
  }
}

export function getDictionaryContextForDialect(dialectId: string, dataset: DialectDataset): string[] {
  const dialectMappings = dataset.mappings.filter((m) => m.dialectId === dialectId);
  const tokens = new Set<string>();
  for (const mapping of dialectMappings) {
    tokens.add(mapping.localPhrase);
    for (const token of mapping.dictionaryTokens) {
      if (token.trim()) tokens.add(token.trim());
    }
  }
  return Array.from(tokens);
}
