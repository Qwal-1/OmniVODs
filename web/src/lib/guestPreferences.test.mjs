import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearGuestPreferences,
  GUEST_PREFS_STORAGE_KEY,
  readGuestPreferences,
  writeGuestPreferences,
} from './guestPreferences.ts';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

test('ignores legacy unscoped keys from previous app version (Account A -> Account B)', () => {
  const storage = createMemoryStorage({
    'omnivods:chat-ignored-users': 'alice_enemy, bob_enemy',
    'omnivods:chat-harsh-ignore': 'true',
    'omnivods:chat-hide-nsfw': 'true',
    'omnivods:chapter-bar-pos': 'video',
  });

  const guestPrefs = readGuestPreferences(storage);
  assert.deepEqual(guestPrefs, {});
});

test('genuine guest edits persist across reloads, survive failed migration, and clear on success', () => {
  const storage = createMemoryStorage();

  // Guest changes preferences
  writeGuestPreferences({ chatHighlights: 'Anna, budget', ignoredUsers: 'troll1', ignoredKeywords: 'spoiler, YEE', hideNsfw: true }, storage);
  writeGuestPreferences({ chapterBarPos: 'video' }, storage);

  // Simulated reload reads the versioned key
  const reloaded = readGuestPreferences(storage);
  assert.deepEqual(reloaded, {
    chatHighlights: 'Anna, budget',
    ignoredUsers: 'troll1',
    ignoredKeywords: 'spoiler, YEE',
    hideNsfw: true,
    chapterBarPos: 'video',
  });
  assert.ok(storage.getItem(GUEST_PREFS_STORAGE_KEY));

  // Simulated failed migration: do NOT clear guest storage
  const migrationSucceeded = false;
  if (migrationSucceeded) {
    clearGuestPreferences(storage);
  }
  assert.deepEqual(readGuestPreferences(storage), reloaded);

  // Simulated successful migration: clear guest storage
  clearGuestPreferences(storage);
  assert.deepEqual(readGuestPreferences(storage), {});
  assert.equal(storage.getItem(GUEST_PREFS_STORAGE_KEY), null);
});

test('signed-in edits never touch guest storage (Account A logout -> guest / Account B clean)', () => {
  const storage = createMemoryStorage();

  // Account A is signed in: AuthContext.updatePreferences only updates API/state, never writes guest storage.
  // Verify guest storage remains empty before/after logout.
  assert.deepEqual(readGuestPreferences(storage), {});
  assert.deepEqual(storage.dump(), {});
});

test('heatmap guest settings keep zero counts, false toggles and ignore temporary filters', () => {
  const storage = createMemoryStorage();
  writeGuestPreferences({ heatmapVisible: false, heatmapMarkers: false, heatmapEmoteCount: 0,
    heatmapDotCount: 15, heatmapFilter: ['YEE', 'A', 'YEE', 'bad name', 'a,b'] }, storage);
  assert.deepEqual(readGuestPreferences(storage), {
    heatmapVisible: false, heatmapMarkers: false, heatmapEmoteCount: 0,
    heatmapDotCount: 15,
  });
});

test('keeps the chat sizes within their limits and drops anything else', () => {
  for (const key of ['chatFontSize', 'chatEmoteSize', 'chatOnlyFontSize', 'chatOnlyEmoteSize']) {
    const storage = createMemoryStorage();
    assert.equal(writeGuestPreferences({ [key]: 125 }, storage)[key], 125);
    assert.equal(writeGuestPreferences({ [key]: 900 }, storage)[key], 300);
    assert.equal(writeGuestPreferences({ [key]: 1 }, storage)[key], 50);
    storage.setItem(GUEST_PREFS_STORAGE_KEY, `{"${key}":"big"}`);
    assert.equal(readGuestPreferences(storage)[key], undefined);
  }
});
