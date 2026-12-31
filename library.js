'use strict'

const BGM_URL_RE = /https?:\/\/(?:bgm\.tv|bangumi\.tv|chii\.in)\/subject\/(\d+)/i

function stripHtml(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

function extractBgmId(relatedSites) {
  if (!Array.isArray(relatedSites)) return null
  for (const s of relatedSites) {
    if (!s || typeof s.url !== 'string') continue
    const m = s.url.match(BGM_URL_RE)
    if (m) return Number(m[1])
  }
  return null
}

function buildLibraryData(gamesMap, collectionsMap) {
  const gameToCollections = new Map()
  const collectionNames = []

  for (const [colId, col] of Object.entries(collectionsMap || {})) {
    if (!col || colId.startsWith('_') || !col.name) continue
    collectionNames.push(col.name)
    for (const gid of Array.isArray(col.games) ? col.games : []) {
      if (!gameToCollections.has(gid)) gameToCollections.set(gid, [])
      gameToCollections.get(gid).push(col.name)
    }
  }

  const byStatus = {
    unplayed: 0,
    playing: 0,
    partial: 0,
    finished: 0,
    multiple: 0,
    shelved: 0
  }

  let totalPlayTimeMs = 0
  const allTagCounts = new Map()
  const games = []

  for (const [id, doc] of Object.entries(gamesMap || {})) {
    if (!doc || id.startsWith('_')) continue
    const meta = doc.metadata || {}
    const rec = doc.record || {}
    const status = rec.playStatus || 'unplayed'
    byStatus[status] = (byStatus[status] || 0) + 1

    const playTimeMs = typeof rec.playTime === 'number' ? rec.playTime : 0
    totalPlayTimeMs += playTimeMs
    const playTimeHours = Math.round((playTimeMs / 3600000) * 100) / 100
    const score = typeof rec.score === 'number' ? rec.score : -1
    const tags = Array.isArray(meta.tags) ? meta.tags.filter(Boolean) : []
    const genres = Array.isArray(meta.genres) ? meta.genres.filter(Boolean) : []

    // Combined unique feature labels (tags + genres) for tag diagnosis
    const featureTags = Array.from(new Set([...tags, ...genres]))

    for (const t of tags) {
      allTagCounts.set(t, (allTagCounts.get(t) || 0) + 1)
    }

    const plain = stripHtml(meta.description)
    const description = plain.length > 200 ? plain.slice(0, 200) + '...' : plain

    games.push({
      id,
      name: meta.name || meta.originalName || id,
      originalName: meta.originalName || '',
      playStatus: status,
      playTimeHours,
      score,
      addDate: rec.addDate || '',
      releaseDate: meta.releaseDate || '',
      developers: Array.isArray(meta.developers) ? meta.developers : [],
      genres,
      tags,
      featureTags,
      collections: gameToCollections.get(id) || [],
      nsfw: Boolean(doc.apperance?.nsfw),
      description,
      bgmId: extractBgmId(meta.relatedSites),
      vndbId: meta.vndbId || ''
    })
  }

  games.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  const topTags = Array.from(allTagCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 30)
    .map(([tag, count]) => ({ tag, count }))

  return {
    loadedAt: new Date().toISOString(),
    summary: {
      totalGames: games.length,
      byStatus,
      totalPlayHours: Math.round((totalPlayTimeMs / 3600000) * 10) / 10,
      collections: Array.from(new Set(collectionNames)).sort((a, b) => a.localeCompare(b, 'zh-CN')),
      topTags
    },
    games
  }
}

/**
 * Compute sampling weight for each game according to weightMode:
 * - 'uniform': equal weight 1
 * - 'oldest': older addDate gets higher weight (backlog dust-buster)
 * - 'newest': newer addDate gets higher weight
 * - 'highScore': higher score gets higher weight
 */
function computeWeights(games, weightMode = 'uniform') {
  if (!games || games.length === 0) return []
  if (weightMode === 'uniform') return games.map(() => 1)

  if (weightMode === 'highScore') {
    return games.map((g) => {
      if (typeof g.score === 'number' && g.score > 0) {
        return 1 + Math.pow(g.score / 5, 2)
      }
      return 1
    })
  }

  // oldest / newest by addDate rank
  const timestamps = games.map((g, i) => {
    const t = Date.parse(g.addDate || g.releaseDate || '')
    return { i, t: Number.isFinite(t) ? t : null }
  })
  const valid = timestamps.filter((x) => x.t !== null).sort((a, b) => a.t - b.t)
  const rankMap = new Map()
  const denom = Math.max(1, valid.length - 1)
  valid.forEach((x, idx) => {
    rankMap.set(x.i, idx / denom) // 0 = oldest, 1 = newest
  })

  return games.map((_, i) => {
    if (!rankMap.has(i)) return 1.5
    const norm = rankMap.get(i)
    return weightMode === 'oldest' ? 1 + (1 - norm) * 4 : 1 + norm * 4
  })
}

function weightedPick(games, count = 1, weightMode = 'uniform', rng = Math.random) {
  const pool = [...(games || [])]
  const weights = computeWeights(pool, weightMode)
  const picked = []
  const target = Math.min(Math.max(1, count), pool.length)

  for (let k = 0; k < target; k++) {
    let total = 0
    for (let i = 0; i < weights.length; i++) total += weights[i]
    let r = rng() * total
    let chosenIdx = pool.length - 1
    for (let i = 0; i < weights.length; i++) {
      r -= weights[i]
      if (r <= 0) {
        chosenIdx = i
        break
      }
    }
    picked.push(pool[chosenIdx])
    pool.splice(chosenIdx, 1)
    weights.splice(chosenIdx, 1)
  }
  return picked
}

/**
 * Tag-diagnosis scoring & optimal next-tag picker inspired by
 * "次に恋するヒロイン診断" (4 * p * (1 - p) Gini/entropy split).
 */
function rankDiagnosisGames(games, answers, exactMode = false) {
  const likes = answers.filter((a) => a.choice === 'like').map((a) => a.tag)
  const nopes = answers.filter((a) => a.choice === 'nope').map((a) => a.tag)

  let filtered = games
  if (exactMode) {
    filtered = games.filter((g) => {
      const set = new Set(g.featureTags || g.tags || [])
      for (const t of likes) if (!set.has(t)) return false
      for (const t of nopes) if (set.has(t)) return false
      return true
    })
  }

  const scored = filtered.map((g) => {
    const set = new Set(g.featureTags || g.tags || [])
    const matchedLikes = likes.filter((t) => set.has(t))
    const avoidedNopes = nopes.filter((t) => !set.has(t))
    const hitNopes = nopes.filter((t) => set.has(t))

    // Weighted score: LIKE hit (+3), LIKE miss (-1.5), NOPE avoided (+0.8), NOPE hit (-3.5)
    const rawScore =
      matchedLikes.length * 3 -
      (likes.length - matchedLikes.length) * 1.5 +
      avoidedNopes.length * 0.8 -
      hitNopes.length * 3.5

    const maxPossible = Math.max(1, likes.length * 3 + nopes.length * 0.8)
    const minPossible = -(likes.length * 1.5 + nopes.length * 3.5)
    const pct =
      answers.length === 0
        ? 100
        : Math.max(
            0,
            Math.min(100, Math.round(((rawScore - minPossible) / (maxPossible - minPossible || 1)) * 100))
          )

    return {
      game: g,
      score: rawScore,
      matchPct: pct,
      matchedLikes,
      avoidedNopes,
      hitNopes
    }
  })

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (b.matchedLikes.length !== a.matchedLikes.length) {
      return b.matchedLikes.length - a.matchedLikes.length
    }
    return (b.game.score || 0) - (a.game.score || 0)
  })

  return scored
}

function pickNextDiagnosisTag(games, answers, skippedTags = [], exactMode = false, rng = Math.random) {
  const used = new Set([...answers.map((a) => a.tag), ...skippedTags])
  const ranked = rankDiagnosisGames(games, answers, exactMode)
  const pool = exactMode ? ranked.map((r) => r.game) : ranked.slice(0, Math.min(80, ranked.length)).map((r) => r.game)

  if (pool.length <= 1) return null

  const counts = new Map()
  for (const g of pool) {
    for (const tag of g.featureTags || g.tags || []) {
      if (used.has(tag)) continue
      counts.set(tag, (counts.get(tag) || 0) + 1)
    }
  }

  let bestTag = null
  let bestScore = -Infinity
  for (const [tag, count] of counts.entries()) {
    // Only ask tags that actually split the current pool (avoid 0% or 100% useless questions)
    if (count <= 0 || count >= pool.length) continue
    const p = count / pool.length
    // 4 * p * (1 - p) peaks at 1.0 when p = 0.5
    const splitQuality = 4 * p * (1 - p)
    const jitter = rng() * 0.04
    const val = splitQuality + jitter
    if (val > bestScore) {
      bestScore = val
      bestTag = { tag, count, total: pool.length }
    }
  }

  return bestTag
}

module.exports = {
  buildLibraryData,
  stripHtml,
  computeWeights,
  weightedPick,
  rankDiagnosisGames,
  pickNextDiagnosisTag
}
