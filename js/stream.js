/**
 * Wikimedia EventStreams client with dual-priority classification
 * (Global pulse + Hebrew/topical priority) and offline JSON fallback.
 */

const STREAM_URL = 'https://stream.wikimedia.org/v2/stream/recentchange';
const FALLBACK_URL = './data/recorded-edits.json';

const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const IPV6_RE = /^[0-9a-fA-F:]+:[0-9a-fA-F:]*$/;
const TEMP_USER_RE = /^~\d{4}-/;

const TOPICAL_KEYWORDS = [
  'כנסת', 'ממשל', 'בחיר', 'מלחמ', 'מחא', 'צנזור', 'דמוקרט', 'בינה', 'תקשור',
  'זכויות', 'שלום', 'ביטחון', 'ירושלים', 'ישראל', 'עזה', 'לבנון', 'איראן',
  'חופש', 'עיתונות',
  'election', 'war', 'conflict', 'government', 'parliament', 'censorship',
  'propaganda', 'disinformation', 'surveillance', 'protest', 'democracy',
  'artificial intelligence', 'privacy', 'human rights', 'freedom of', 'press',
  'israel', 'ukraine', 'russia', 'china', 'trump', 'climate', 'media', 'truth', 'wikipedia'
];

// Exclude noisy automatic wikidata/commons churn from dominating readable slots
const NOISY_WIKIS = new Set(['wikidatawiki', 'commonswiki', 'metawiki', 'specieswiki']);

export function isAnonymousUser(user = '') {
  return IPV4_RE.test(user) || IPV6_RE.test(user) || TEMP_USER_RE.test(user);
}

export function isTopicalTitle(title = '') {
  const lower = title.toLowerCase();
  return TOPICAL_KEYWORDS.some((kw) => lower.includes(kw));
}

export class WikimediaStream {
  constructor({ onEdit, onStatusChange, onMetrics }) {
    this.onEdit = onEdit;
    this.onStatusChange = onStatusChange;
    this.onMetrics = onMetrics;

    this.eventSource = null;
    this.mode = 'connecting'; // 'live' | 'backup' | 'connecting'
    this.forcedBackup = false;
    this.errorCount = 0;
    this.connectTimeoutId = null;

    this.backupRecords = null;
    this.backupTimerId = null;
    this.backupIndex = 0;

    // Rolling 60s window for real-time Narrative Volatility computation
    this.recentWindow = [];
    this.metricsIntervalId = null;
    this.lastEventAt = 0;
    this.totalEvents = 0;
  }

  async start() {
    this.startMetricsLoop();
    if (this.forcedBackup) {
      await this.startBackup('manual');
    } else {
      this.connectLive();
    }
  }

  stop() {
    this.teardownLive();
    this.teardownBackup();
    if (this.metricsIntervalId) {
      clearInterval(this.metricsIntervalId);
      this.metricsIntervalId = null;
    }
  }

  async toggleMode() {
    this.forcedBackup = !this.forcedBackup;
    if (this.forcedBackup) {
      this.teardownLive();
      await this.startBackup('manual');
    } else {
      this.teardownBackup();
      this.connectLive();
    }
    return this.mode;
  }

  connectLive() {
    this.teardownLive();
    this.teardownBackup();
    this.errorCount = 0;
    this.setStatus('connecting');

    try {
      this.eventSource = new EventSource(STREAM_URL);
    } catch (err) {
      console.warn('EventSource initialization failed, falling back to recorded JSON:', err);
      this.startBackup('error');
      return;
    }

    // If no event arrives within 6 seconds, switch seamlessly to backup
    this.connectTimeoutId = setTimeout(() => {
      if (this.mode !== 'live') {
        console.warn('Wikimedia stream timeout; switching to recorded backup JSON.');
        this.teardownLive();
        this.startBackup('timeout');
      }
    }, 6000);

    this.eventSource.onopen = () => {
      this.errorCount = 0;
    };

    this.eventSource.onmessage = (event) => {
      if (this.mode !== 'live') {
        if (this.connectTimeoutId) {
          clearTimeout(this.connectTimeoutId);
          this.connectTimeoutId = null;
        }
        this.setStatus('live');
      }

      try {
        const raw = JSON.parse(event.data);
        this.processRawEvent(raw, 'live');
      } catch {
        // Ignore malformed SSE payloads
      }
    };

    this.eventSource.onerror = () => {
      this.errorCount += 1;
      if (this.errorCount >= 3 && !this.forcedBackup) {
        console.warn('Wikimedia stream disconnected; activating recorded backup JSON.');
        this.teardownLive();
        this.startBackup('disconnect');
      }
    };
  }

  teardownLive() {
    if (this.connectTimeoutId) {
      clearTimeout(this.connectTimeoutId);
      this.connectTimeoutId = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
  }

  async loadBackupRecords() {
    if (this.backupRecords) return this.backupRecords;
    const res = await fetch(FALLBACK_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`Failed to fetch backup stream (${res.status})`);
    this.backupRecords = await res.json();
    return this.backupRecords;
  }

  async startBackup(reason = 'fallback') {
    this.teardownBackup();
    this.setStatus('backup', reason);

    try {
      const records = await this.loadBackupRecords();
      if (!records.length) return;

      const scheduleNext = () => {
        // Pace between 140ms and 620ms to mimic real live global + Hebrew pulse
        const record = records[this.backupIndex % records.length];
        this.backupIndex += 1;

        // Clone and add realistic timestamp + slight byte variance on repeat loops
        const loopNum = Math.floor(this.backupIndex / records.length);
        const jitter = loopNum > 0 ? Math.round((Math.random() - 0.5) * 80) : 0;
        const oldLen = record.length?.old ?? 10000;
        const newLen = record.length?.new ?? 10000;
        const cloned = {
          ...record,
          timestamp: Math.floor(Date.now() / 1000),
          length: {
            old: oldLen,
            new: Math.max(0, newLen + jitter)
          }
        };

        this.processRawEvent(cloned, 'backup');

        const delay = record.wiki === 'hewiki' ? 420 + Math.random() * 480 : 140 + Math.random() * 340;
        this.backupTimerId = setTimeout(scheduleNext, delay);
      };

      scheduleNext();
    } catch (err) {
      console.error('Backup stream failed:', err);
    }
  }

  teardownBackup() {
    if (this.backupTimerId) {
      clearTimeout(this.backupTimerId);
      this.backupTimerId = null;
    }
  }

  processRawEvent(raw, source) {
    if (!raw || (raw.type !== 'edit' && raw.type !== 'new')) return;
    if (raw.namespace !== undefined && raw.namespace !== 0) return; // Mainspace articles only

    const wiki = raw.wiki || 'enwiki';
    const title = raw.title || '';
    const user = raw.user || 'unknown';
    const bot = Boolean(raw.bot);
    const oldLen = raw.length?.old ?? 0;
    const newLen = raw.length?.new ?? 0;
    const delta = newLen - oldLen;

    // Skip zero-change null edits
    if (delta === 0 && raw.type !== 'new') return;

    const isHebrew = wiki === 'hewiki' || raw.server_name === 'he.wikipedia.org';
    const isTopical = isTopicalTitle(title);
    const isAnon = isAnonymousUser(user) || Boolean(raw.anon);
    const isNoisy = NOISY_WIKIS.has(wiki);

    // Filter out extreme bot chatter on Wikidata/Commons to preserve clarity
    if (bot && isNoisy && Math.random() > 0.15) return;

    let priority = 'ambient';
    if (isHebrew) {
      priority = 'high';
    } else if (!bot && isTopical && !isNoisy) {
      priority = 'high';
    } else if (!bot && !isNoisy && Math.abs(delta) >= 180) {
      priority = 'medium';
    }

    const absDelta = Math.max(12, Math.abs(delta));
    let mass = Math.min(3.5, Math.log10(absDelta) * 0.72);
    if (isAnon) mass *= 1.42;
    if (isHebrew) mass *= 1.85;
    else if (isTopical) mass *= 1.4;
    if (bot) mass *= 0.45;

    const direction = delta >= 0 ? 'add' : 'delete';

    const editEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestamp: Date.now(),
      type: raw.type,
      source,
      wiki,
      serverName: raw.server_name || `${wiki.replace('wiki', '')}.wikipedia.org`,
      langTag: wiki.replace('wiki', '').toUpperCase().slice(0, 4),
      title,
      user,
      bot,
      isAnon,
      isHebrew,
      isTopical,
      priority,
      oldLen,
      newLen,
      delta,
      direction,
      mass,
      comment: (raw.comment || '').trim()
    };

    this.totalEvents += 1;
    this.lastEventAt = editEvent.timestamp;
    this.recentWindow.push(editEvent);

    if (this.onEdit) {
      this.onEdit(editEvent);
    }
  }

  startMetricsLoop() {
    if (this.metricsIntervalId) clearInterval(this.metricsIntervalId);
    this.metricsIntervalId = setInterval(() => {
      const now = Date.now();
      const cutoff = now - 60_000;
      while (this.recentWindow.length && this.recentWindow[0].timestamp < cutoff) {
        this.recentWindow.shift();
      }

      const count = this.recentWindow.length;
      let deletedBytes = 0;
      let addedBytes = 0;
      let anonCount = 0;
      let priorityCount = 0;

      for (const ev of this.recentWindow) {
        if (ev.delta < 0) deletedBytes += Math.abs(ev.delta);
        else addedBytes += ev.delta;
        if (ev.isAnon) anonCount += 1;
        if (ev.priority === 'high') priorityCount += 1;
      }

      const anonRatio = count > 0 ? anonCount / count : 0;
      // Scale volatility 0..100 organically from edit velocity, deletions, and anon edits
      const velocityTerm = Math.min(42, (count / 120) * 42);
      const deletionTerm = Math.min(34, (Math.log10(deletedBytes + 1) / 5.4) * 34);
      const anonTerm = Math.min(24, anonRatio * 38 + Math.min(10, priorityCount * 1.1));
      const volatility = Math.min(99, Math.round(velocityTerm + deletionTerm + anonTerm));

      if (this.onMetrics) {
        this.onMetrics({
          editsPerMin: count,
          deletedBytesPerMin: deletedBytes,
          addedBytesPerMin: addedBytes,
          anonRatio,
          volatility,
          totalEvents: this.totalEvents
        });
      }
    }, 500);
  }

  setStatus(mode, reason = '') {
    this.mode = mode;
    if (this.onStatusChange) {
      this.onStatusChange({ mode, reason });
    }
  }
}
