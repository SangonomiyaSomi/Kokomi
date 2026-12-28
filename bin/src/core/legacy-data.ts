// One-time, best-effort migration of legacy OpenFish-named data files to Kokomi names.
// Runs before any database or log is opened. Existing data keeps its content; only file names change.
import { existsSync, mkdirSync, readdirSync, renameSync } from 'node:fs'
import { join, relative } from 'node:path'

const OLD_DB = 'openfish.db'
const NEW_DB = 'kokomi.db'
const DB_SUFFIXES = ['', '-wal', '-shm', '-journal']
const SKIP_DIRS = new Set(['tts', 'shell-data', 'workspace', 'node_modules', '.git'])

function freeName(base: string): string {
  if (!existsSync(base)) return base
  for (let i = 1; i < 10_000; i++) {
    const p = `${base}.${i}`
    if (!existsSync(p)) return p
  }
  return base
}

/**
 * Rename legacy `openfish.db*` (main, each pet, trash, backups) and `logs/openfish.log*`
 * to `kokomi.db*` / `logs/kokomi.log*`. If both old and new exist, the new file stays
 * active and the old set is preserved under `backups/legacy-db-<timestamp>/` with
 * Kokomi names instead of overwriting anything.
 */
export function migrateLegacyDataFiles(home: string): void {
  if (!existsSync(home)) return
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  let backupRoot = ''
  const backupDirFor = (dir: string): string => {
    if (!backupRoot) backupRoot = join(home, 'backups', `legacy-db-${stamp}`)
    const rel = dir === home ? 'main' : relative(home, dir).replace(/[\\/]+/g, '-') || 'main'
    const target = join(backupRoot, rel)
    mkdirSync(target, { recursive: true })
    return target
  }

  const migrateSet = (dir: string) => {
    const old = DB_SUFFIXES.filter((s) => existsSync(join(dir, OLD_DB + s)))
    if (!old.length) return
    const hasNew = DB_SUFFIXES.some((s) => existsSync(join(dir, NEW_DB + s)))
    if (!hasNew) {
      // Move WAL/SHM/journal first, the main DB last, so the set stays together.
      for (const s of ['-wal', '-shm', '-journal', '']) {
        const src = join(dir, OLD_DB + s)
        const dst = join(dir, NEW_DB + s)
        if (existsSync(src) && !existsSync(dst)) {
          try { renameSync(src, dst) } catch {}
        }
      }
    }
    // Anything still carrying the old name is a collision (or a leftover); keep it under backups/.
    for (const s of old) {
      const src = join(dir, OLD_DB + s)
      if (!existsSync(src)) continue
      try {
        const dstDir = backupDirFor(dir)
        renameSync(src, freeName(join(dstDir, NEW_DB + s)))
      } catch {}
    }
  }

  const walk = (dir: string, depth = 0) => {
    if (depth > 8) return
    migrateSet(dir)
    let entries: { name: string; isDirectory(): boolean }[] = []
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue
      walk(join(dir, e.name), depth + 1)
    }
  }
  try { walk(home) } catch {}

  // Logs: openfish.log, openfish.log.1, ... -> kokomi.log*
  const logs = join(home, 'logs')
  if (!existsSync(logs)) return
  try {
    for (const name of readdirSync(logs)) {
      if (!name.startsWith('openfish.log')) continue
      const suffix = name.slice('openfish.log'.length)
      const src = join(logs, name)
      const dst = join(logs, 'kokomi.log' + suffix)
      try {
        renameSync(src, existsSync(dst) ? freeName(join(logs, `kokomi-legacy-${stamp}` + suffix)) : dst)
      } catch {}
    }
  } catch {}
}
