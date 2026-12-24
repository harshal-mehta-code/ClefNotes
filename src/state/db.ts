/**
 * Scores live on this device. Nothing is uploaded, so there is nothing to sign into.
 *
 * What was read off a page and the picture of that page are kept apart, so the shelf can be listed
 * without loading either.
 */
import Dexie, { type Table } from 'dexie';
import type { InstrumentId } from '../audio/instruments';
import type { Facts } from '../omr/model';
import type { PartChoices } from '../score/parts';

export interface Mix {
  volume: number;
  instrument: InstrumentId | null;
}
/** What the shelf shows, and how someone left the score. */
export interface Work {
  id: string;
  title: string;
  addedAt: number;
  openedAt: number;
  source: 'pdf' | 'picture';
  /** Page sizes, in the units the reading is in. */
  pages: Array<{ w: number; h: number }>;
  thumb: Blob | null;
  parts: number;
  bpm: number | null;
  mix: Record<string, Mix>;
}
export interface Reading {
  id: string;
  facts: Facts;
  choices: PartChoices;
  /** Bars someone has looked at and found right. */
  checked: number[];
}
export interface Sheet {
  id: string;
  page: number;
  image: Blob;
}
/** A score as versions before rhythm was read kept it. */
export interface OldScore {
  id: string;
  title: string;
  addedAt?: number;
  openedAt?: number;
  pages?: Array<{ image: string }>;
}

class Shelf extends Dexie {
  scores!: Table<OldScore, string>;
  settings!: Table<{ key: string; value: unknown }, string>;
  works!: Table<Work, string>;
  readings!: Table<Reading, string>;
  sheets!: Table<Sheet, [string, number]>;
  constructor() {
    super('clefnotes');
    this.version(2).stores({ scores: 'id, title, openedAt', settings: 'key' });
    this.version(3).stores({ works: 'id, openedAt', readings: 'id', sheets: '[id+page], id' });
  }
}
export const db = new Shelf();

export async function saveNew(w: Work, r: Reading, sheets: Sheet[]) {
  await db.transaction('rw', db.works, db.readings, db.sheets, async () => {
    await db.works.put(w);
    await db.readings.put(r);
    await db.sheets.bulkPut(sheets);
  });
}

export async function remove(id: string) {
  await db.transaction('rw', db.works, db.readings, db.sheets, async () => {
    await db.works.delete(id);
    await db.readings.delete(id);
    await db.sheets.where('id').equals(id).delete();
  });
}
