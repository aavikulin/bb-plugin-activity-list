// Smoke checks for bounded, symlink-safe one-time started-threads ledger backfill.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MAX_STORED_ORIGINS_BYTES, serializeOrigins } from "../../src/origin.ts";
import {
  isBackfillMarkerComplete,
  mergeBackfilledOrigins,
  parseStartedThreadsLedger,
  STARTED_THREADS_FILENAME,
  scanStartedThreadsLedgers,
  THREAD_STORAGE_DIRNAME,
} from "../../src/origin-backfill.ts";
import type { SmokeCheck } from "./fixtures.ts";

export const backfillChecks: readonly SmokeCheck[] = [
  [
    "started-threads ledger parsing and backfill merging keep live origins within byte and count caps",
    () => {
      const ledger = [
        "# comment line",
        "",
        "thr_helper1 helper",
        "thr_main1 main",
        "thr_helper1 main",
        "thr_bare\r",
        "thr_owner main",
        `thr_${"z".repeat(80)} main`,
        "not_a_thread helper",
        "__proto__ helper",
      ].join("\n");
      // Deduplicates keeping newest occurrence and rejects oversized (>64 char) forged ids.
      assert.deepEqual(parseStartedThreadsLedger(ledger, "thr_owner"), [
        "thr_main1",
        "thr_helper1",
        "thr_bare",
      ]);

      const existing = new Map<string, "agent" | "automation">([
        ["thr_auto", "automation"],
        ["thr_live", "agent"],
      ]);
      const merged = mergeBackfilledOrigins(
        existing,
        ["thr_old1", "thr_auto", "thr_excluded", "thr_old2", "thr_old1"],
        new Set(["thr_excluded"]),
        3,
      );
      // Cap of 3 keeps the newest backfilled id plus both live entries, never
      // overwriting thr_auto or evicting live entries behind older history.
      assert.equal(merged.added, 1);
      assert.deepEqual(serializeOrigins(merged.origins), {
        thr_old1: "agent",
        thr_auto: "automation",
        thr_live: "agent",
      });

      // Byte budget caps backfill so KV serialization can never exceed 256 KiB.
      const manyLong = Array.from(
        { length: 1_200 },
        (_, i) => `thr_${String(i).padStart(4, "0")}_${"a".repeat(200)}`,
      );
      const byteBounded = mergeBackfilledOrigins(existing, manyLong);
      assert.ok(
        Buffer.byteLength(JSON.stringify(serializeOrigins(byteBounded.origins)), "utf8") <=
          MAX_STORED_ORIGINS_BYTES,
      );
      assert.equal(byteBounded.origins.get("thr_auto"), "automation");
      assert.equal(byteBounded.origins.get("thr_live"), "agent");

      assert.equal(isBackfillMarkerComplete({ completedAt: 1_700_000_000_000 }), true);
      assert.equal(isBackfillMarkerComplete({ completedAt: 0 }), false);
      assert.equal(isBackfillMarkerComplete(null), false);
    },
  ],
  [
    "ledger backfill scanner orders by mtime, bounds results, skips symlinks/oversized, honors abort",
    async () => {
      const tmp = await mkdtemp(path.join(os.tmpdir(), "activity-list-smoke-"));
      try {
        // Missing thread-storage directory returns empty cleanly.
        assert.deepEqual(await scanStartedThreadsLedgers(tmp), {
          threadIds: [],
          ledgerCount: 0,
          skippedCount: 0,
        });

        const storage = path.join(tmp, THREAD_STORAGE_DIRNAME);
        // Deliberately name the older dir lexically first so it is scanned before the newer dir.
        const dirOld = path.join(storage, "thr_parent_a_old");
        const dirNew = path.join(storage, "thr_parent_z_new");
        const dirBig = path.join(storage, "thr_parent_big");
        const dirSymFile = path.join(storage, "thr_parent_sym");
        const externalDir = path.join(tmp, "outside");
        await Promise.all([
          mkdir(dirOld, { recursive: true }),
          mkdir(dirNew, { recursive: true }),
          mkdir(dirBig, { recursive: true }),
          mkdir(dirSymFile, { recursive: true }),
          mkdir(externalDir, { recursive: true }),
        ]);

        const oldFile = path.join(dirOld, STARTED_THREADS_FILENAME);
        const newFile = path.join(dirNew, STARTED_THREADS_FILENAME);
        const bigFile = path.join(dirBig, STARTED_THREADS_FILENAME);
        const outsideFile = path.join(externalDir, STARTED_THREADS_FILENAME);
        await writeFile(oldFile, "thr_first main\nthr_shared main\nthr_parent_a_old helper\n");
        await writeFile(newFile, "thr_second main\nthr_shared helper\n");
        await writeFile(bigFile, `${"thr_big main\n".repeat(40)}`);
        await writeFile(outsideFile, "thr_secret_leak main\n");

        const tOld = new Date("2026-01-01T00:00:00Z");
        const tNew = new Date("2026-02-01T00:00:00Z");
        await utimes(oldFile, tOld, tOld);
        await utimes(newFile, tNew, tNew);

        await symlink(outsideFile, path.join(dirSymFile, STARTED_THREADS_FILENAME));
        await symlink(externalDir, path.join(storage, "thr_symlink_dir"));

        const result = await scanStartedThreadsLedgers(tmp, { maxFileBytes: 128 });
        assert.deepEqual(result.threadIds, ["thr_first", "thr_second", "thr_shared"]);
        assert.equal(result.ledgerCount, 2);
        assert.equal(result.skippedCount, 2);

        const capped = await scanStartedThreadsLedgers(tmp, { maxFileBytes: 128, maxResults: 2 });
        assert.deepEqual(capped.threadIds, ["thr_second", "thr_shared"]);

        const aborted = new AbortController();
        aborted.abort();
        assert.deepEqual(await scanStartedThreadsLedgers(tmp, { signal: aborted.signal }), {
          threadIds: [],
          ledgerCount: 0,
          skippedCount: 0,
        });
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
  ],
];
