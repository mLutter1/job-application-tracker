/**
 * Job application tracker: Gmail -> this Google Sheet.
 *
 * Run `setup` once. After that it updates itself every morning, or use the
 * "Job tracker" menu in the sheet. The app page is in Index.html.
 * It can only READ Gmail: it cannot send, change or delete emails.
 */

// ---------- Settings you may want to change ----------
const LOOKBACK_DAYS = 450;     // how far back to search
const FOLLOW_UP_DAYS = 14;     // highlight "Applied" rows with no news for this long
const YOUR_TURN_DAYS = 30;     // after this, an unanswered email is no longer "your turn"
const QUIET_DAYS = 60;         // after this, a job counts as "gone quiet"
const DAILY_HOUR = 7;          // hour of the daily update

// ---------- Sheet layout ----------
const SHEET = 'Applications';
const DONE_SHEET = 'Processed emails';
const HEADERS = ['Company', 'Role', 'Status', 'Applied on', 'Last email', 'Days since',
                 'Check?', 'Last subject', 'Email link', 'Notes', 'Thread IDs',
                 // Used by the app, hidden in the sheet:
                 'Last from', 'Handled on', 'Diary status', 'Job ID', 'Status since'];
const COL = { company: 0, role: 1, status: 2, applied: 3, last: 4, days: 5,
              check: 6, subject: 7, link: 8, notes: 9, threads: 10,
              from: 11, handled: 12, diary: 13, id: 14, since: 15 };
const STATUSES = ['Applied', 'Test task', 'Interview', 'Offer', 'Rejected', 'Withdrawn'];
const RANK = { 'Applied': 0, 'Test task': 1, 'Interview': 2, 'Offer': 3 };
const RULES_VERSION = '6';      // when this changes, old emails are read again with the new rules
const DAY_MS = 86400000;
const MAX_RUN_MS = 3.5 * 60 * 1000; // Google stops scripts after 6 minutes

// ---------- What to search for ----------
const INCOMING_WORDS = [
  '"your application"', '"for applying"', '"you applied"', '"your interest in"', '"your candidacy"',
  '"job interview"', '"interview invitation"', '"an interview"', '"coding challenge"', '"test assignment"',
  '"home assignment"', '"job offer"', '"offer letter"', '"other candidates"',
  'kandideerimine', 'kandideerimise', 'kandideerimast', 'kandideerisid', 'kandideerisite', 'kandidatuur',
  'kandidatuuri', 'tööintervjuu', 'tööintervjuule', 'töövestlus', 'töövestlusele', 'vestlusele',
  'proovitöö', 'testülesanne', '"osutunud valituks"', '"teiste kandidaatidega"', '"sinu avaldus"', '"teie avaldus"',
  '"move forward"', '"moving forward"', '"not been selected"', '"has been filled"', '"recruitment process"',
  'värbamisprotsess', 'värbamisprotsessi',
  '"successfully applied"', '"Sinu CV on saadetud"', '"Kandideerimise kinnitus"', 'konkursil', 'konkursi',
  // Recruiting systems: everything they send you is about a job.
  'from:teamtailor-mail.com', 'from:greenhouse-mail.io', 'from:ashbyhq.com', 'from:workablemail.com',
  'from:hire.lever.co', 'from:smartrecruiters.com', 'from:recruitee.com', 'from:bamboohr.com'
];
const SENT_WORDS = ['kandideerin', 'kandideerida', 'kandideerimine', '"motivation letter"', 'motivatsioonikiri',
  'CV', 'resume', '"cover letter"', '"applying for"', '"apply for"'];

// ---------- How to recognise each stage ----------
const RULES = {
  'Rejected': [
    // "decided not to move forward", "won't be moving forward", "unable to take your application further"
    /(?:\bnot|n't|unable|cannot) (?:\S+ ){0,3}?(?:mov|proceed|progress|go|continu|tak)(?:e|ed|ing)? (?:you |it |your \S+ )?(?:forward|ahead|further|to the next|on to the next|with you)/i,
    /(?:mov|proceed|progress|go|continu)(?:e|ed|ing)? (?:forward |ahead |on )?with (?:\S+ ){0,2}?(?:an)?(?:other|different)\b/i,
    /(?:chosen|selected|decided|moving|proceeding) (?:\S+ ){0,6}(?:candidate|applicant)s? (?:who|whose) (?:\S+ ){0,8}(?:closer|closely|better|stronger)/i,
    /(?:have|has|had|were|was|been|are)(?: not|n't) (?:been )?(?:selected|successful|shortlisted|chosen)/i,
    /(?:application|candidacy) (?:\S+ ){0,3}(?:unsuccessful|rejected|declined)/i,
    /\bnot (?:be )?(?:the |a )?(?:right|best|good|strong) (?:fit|match)\b/i,
    /regret to inform/i, /(?:unable|not able) to offer you/i,
    /(?:position|role|vacancy) (?:has|is|was) (?:(?:already|now|since) )?(?:been )?(?:filled|cancelled|canceled|put on hold)/i,
    /ei osutunud (?:\S+ ){0,3}(?:valituks|edukaks)/i, /osutus (?:\S+ ){0,2}valituks (?:\S+ )?teine/i,
    /(?:otsustasi|otsustanud|valisime|valinud|jätka|eelistasi|liigu)\S* (?:\S+ ){0,5}(?:teis(?:e|te)|sobivama(?:te)?) kandidaa/i,
    /(?:otsusta|valisi|valinud)\S* (?:\S+ ){0,6}kandidaatidega,? kes/i,
    /valik (?:\S+ ){0,3}langes (?:\S+ ){0,3}teis/i,
    /kandidatuuri\S* (?:\S+ ){0,2}ei (?:jätka|arvesta)/i,
    /edasi (?:minna|liikuda) (?:\S+ ){0,4}kandidaa(?:di|ti)/i,
    /\bei (?:\S+ ){0,3}?(?:saa|kutsu|vali|liigu|jätka|pääse)\S* (?:\S+ ){0,5}(?:järgmisse|edasi|kandidatuuri)/i,
    /(?:ametikoht|positsioon|töökoht) (?:\S+ ){0,2}(?:täidetud|täitunud)/i
  ],
  'Offer': [
    /(?:pleased|happy|delighted|excited|like) to (?:extend (?:you )?|make you |offer you )(?:an? |the )?(?:job |formal )?(?:offer|position|role|job)/i,
    /\byour (?:job offer|offer letter)\b/i,
    /(?:soovime|soovin|tahame|tahaksime) (?:\S+ ){0,3}(?:pakkuda|teha) (?:\S+ ){0,5}(?:tööpakkumi|ametikoh|töökoh)/i,
    /teeme (?:sulle|teile) (?:\S+ ){0,2}(?:töö)?pakkumise/i
  ],
  'Interview': [
    /invit(?:e|ing) you (?:\S+ ){0,6}(?:interview|call|meeting|conversation|chat)/i,
    /(?:schedule|book|arrange|set up) (?:\S+ ){0,4}(?:interview|call|chat)\b/i,
    /interview (?:invitation|confirmation|confirmed|scheduled)/i, /(?:invitation|invite) (?:to|for) (?:\S+ ){0,4}interview/i,
    /your (?:\S+ ){0,2}interview (?:with|is|on|at|has been)/i,
    /kutsu\S* (?:\S+ ){0,6}(?:\S*vestlus|\S*intervjuu)/i, /(?:töövestlus|tööintervjuu)(?:ele|le)\b/i,
    /(?:vestluse|intervjuu) (?:aeg|aja|kinnitus)/i
  ],
  'Test task': [
    /(?:coding|technical|programming) (?:challenge|test|assignment|assessment|task)/i,
    /(?:home|take-home|test) (?:assignment|task|exercise)/i,
    /proovitöö/i, /prooviülesan/i, /testülesan/i, /kodu(?:ne )?(?:töö|ülesan)/i
  ],
  'Applied': [
    /(?:thank you|thanks) (?:\S+ ){0,3}(?:for|your) (?:\S+ ){0,3}(?:applying|application|interest in)/i,
    /(?:received|receipt of|reviewing|review) your (?:\S+ ){0,3}application/i,
    /your application (?:\S+ ){0,8}(?:received|submitted|sent|was sent|complete)/i,
    /you(?:'ve| have)? (?:successfully )?applied (?:for|to)/i,
    /(?:aitäh|täname|tänan)\S* (?:\S+ ){0,5}kandideeri/i, /kandideeri\S* (?:\S+ ){0,5}(?:kätte|õnnestus|edastatud|saadetud|laekunud)/i,
    /(?:avaldus|kandidatuur|CV)\S* (?:\S+ ){0,4}(?:kätte|edastatud|saadetud|laekunud|vastu võetud)/i,
    /(?:oleme|saime) (?:\S+ ){0,3}(?:kätte|saanud) (?:\S+ ){0,3}(?:avaldus|kandidatuur|CV)/i
  ]
};
// "If you are selected we will invite you to an interview" is not an invitation.
const CONDITIONAL = /(?:^|[\s,(])(?:if|should you|once|in case|whether|may|might|kui|juhul|võime|võidakse)(?=\s)/i;
const WEAK_REJECTION = /(?:^|\s)(?:unfortunately|kahjuks)(?=[\s,])/i;

// Job adverts and newsletters, not your own applications.
const NOISE_FROM = /jobalerts|job-alerts|jobs-listings|newsletter|uudiskiri|jobs-noreply.*recommend|messages-noreply@linkedin/i;
const NOISE_SUBJECT = /job alert|we are now connected|new jobs? matching|jobs? (?:for you|you may|matching|similar)|new jobs|recommended jobs|tööpakkumised|sobivad töö|uued töö|newsletter|uudiskiri/i;

// Recruiting systems and mail providers: the domain is not the company.
const SHARED_DOMAINS = /(?:^|\.)(?:greenhouse|greenhouse-mail|lever|teamtailor|teamtailor-mail|workable|workablemail|smartrecruiters|ashbyhq|bamboohr|recruitee|personio|myworkday|myworkdayjobs|icims|jobvite|breezy|linkedin|indeed|indeedemail|glassdoor|cv|cvkeskus|cvonline|tootukassa|talendipank|teamdash|recrur|dvinci-easy|50skills|recruitlab|gmail|googlemail|outlook|hotmail|live|yahoo|icloud|mail|online|calendly|google|hackerrank|codility|testgorilla)\.[a-z.]+$/i;

// =====================================================================
// Main functions
// =====================================================================

/** Run this once. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  prepareSheets_(ss);
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'updateTracker')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('updateTracker').timeBased().everyDays(1).atHour(DAILY_HOUR).create();
  updateTracker();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Job tracker').addItem('Update now', 'updateTracker').addToUi();
}

function updateTracker() {
  const props = PropertiesService.getScriptProperties();
  const started = Date.now();
  if (started - Number(props.getProperty('running') || 0) < 6 * 60 * 1000) {
    return 'An update is already running. Try again in a few minutes.';
  }
  props.setProperty('running', String(started));
  try {
    return runUpdate_(props, started);
  } finally {
    props.deleteProperty('running');
  }
}

function runUpdate_(props, started) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const { sheet, done } = withLock_(() => prepareSheets_(ss));
  const outOfTime = () => Date.now() - started > MAX_RUN_MS;
  let failed = 0;
  let unfinished = false;

  // 1. Read new emails. This is slow, so the sheet is not touched yet.
  if (props.getProperty('rulesVersion') !== RULES_VERSION) {
    withLock_(() => startReread_(done));
    props.setProperty('rulesVersion', RULES_VERSION);
  }
  const doneIds = new Set(readColumn_(done, 1));
  const readBefore = new Set(readColumn_(done, 2));
  const me = gmail_(() => Gmail.Users.getProfile('me')).emailAddress;
  const ids = findMessageIds_().filter(id => !doneIds.has(id)).reverse(); // oldest first
  const finished = [];
  const infos = [];
  for (const id of ids) {
    if (outOfTime()) { unfinished = true; break; }
    try {
      const info = analyse_(parseMessage_(gmail_(() => Gmail.Users.Messages.get('me', id, { format: 'full' }))));
      if (info) infos.push(Object.assign(info, { reread: readBefore.has(id) }));
      finished.push(id);
    } catch (e) {
      failed++; // not marked as done, so the next update tries it again
      console.error('Could not read message ' + id + ': ' + e);
    }
  }

  // 2. See who wrote last in each conversation that may have changed.
  const turns = {};
  let turnsComplete = !unfinished;
  for (const threadId of threadsToCheck_(readRows_(sheet), infos, Number(props.getProperty('turnsChecked') || 0))) {
    if (outOfTime()) { unfinished = true; turnsComplete = false; break; }
    try {
      const turn = lastMessage_(gmail_(() => Gmail.Users.Threads.get('me', threadId, THREAD_FIELDS)));
      if (turn) turns[threadId] = turn;
    } catch (e) {
      if (!/not found/i.test(String(e))) turnsComplete = false; // a deleted conversation is fine
      console.error('Could not read conversation ' + threadId + ': ' + e);
    }
  }

  // 3. Save everything quickly, using the sheet as it is right now.
  const counts = withLock_(() => {
    const rows = readRows_(sheet);
    if (infos.some(i => i.reread)) {
      rows.forEach(r => { // repairs names saved by earlier rules
        const old = String(r.v[COL.company]);
        const name = /^info$/i.test(old) ? '' : tidy_(old).replace(/([\wÄÖÕÜäöõü]{2,})\. We$/, '$1');
        if (name !== old) { r.v[COL.company] = name; r.dirty = true; }
      });
    }
    infos.forEach(info => applyToRows_(rows, info, me));
    applyTurns_(rows, turns, me);
    if (infos.some(i => i.reread)) {
      rows.forEach(r => {
        const role = withoutCompany_(cleanRole_(String(r.v[COL.role])), r.v[COL.company]);
        if (role && role !== r.v[COL.role]) { r.v[COL.role] = role; r.dirty = true; }
      });
      mergeDuplicates_(rows);
    }
    writeRows_(sheet, rows.filter(r => !r.gone));
    rows.filter(r => r.gone && r.rowNumber).sort((a, b) => b.rowNumber - a.rowNumber)
      .forEach(r => sheet.deleteRow(r.rowNumber)); // from the bottom up, so row numbers stay right
    if (finished.length) {
      done.getRange(done.getLastRow() + 1, 1, finished.length, 1).setValues(finished.map(id => [id]));
    }
    return {
      added: rows.filter(r => r.isNew && !r.gone).length,
      changed: rows.filter(r => r.dirty && !r.isNew && !r.gone).length,
      merged: rows.filter(r => r.gone).length
    };
  });
  if (turnsComplete) props.setProperty('turnsChecked', String(started));

  const message = counts.added + ' added, ' + counts.changed + ' updated.' +
    (counts.merged ? ' ' + counts.merged + (counts.merged === 1 ? ' duplicate' : ' duplicates') + ' joined.' : '') +
    (failed ? ' ' + failed + ' emails could not be read and will be retried.' : '') +
    (unfinished ? ' There is more to read: run the update again.' : '');
  console.log(message);
  ss.toast(message, 'Job tracker', 15);
  return message;
}

/** One change to the sheet at a time, so the app and the daily update never clash. */
function withLock_(work) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return work();
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/** Waits and tries again when Google says we are reading too fast. */
function gmail_(call) {
  const waits = [8000, 20000, 35000];
  for (let i = 0; ; i++) {
    try {
      return call();
    } catch (e) {
      if (i >= waits.length || !/quota|rate limit|too many/i.test(String(e))) throw e;
      Utilities.sleep(waits[i]);
    }
  }
}

// =====================================================================
// Whose turn is it?
// =====================================================================

const THREAD_FIELDS = {
  format: 'metadata',
  metadataHeaders: ['From', 'Subject', 'Auto-Submitted', 'Precedence', 'List-Unsubscribe']
};

function isClosed_(row) {
  return /^(?:Rejected|Withdrawn)$/.test(row.v[COL.status]);
}

function threadsToCheck_(rows, infos, lastCheck) {
  const oldest = Date.now() - 120 * DAY_MS;
  const ids = new Set(infos.filter(i => !i.grouped && i.date.getTime() > oldest).map(i => i.threadId));
  const recent = lastCheck ? recentThreadIds_(lastCheck - DAY_MS) : null;
  rows.filter(r => !isClosed_(r)).forEach(r => r.threads.filter(t => !/^[ms]/.test(t)).forEach(t => {
    if (recent ? recent.has(t) : time_(r.v[COL.last]) > oldest) ids.add(t);
  }));
  return [...ids];
}

function recentThreadIds_(sinceMs) {
  const ids = new Set();
  let pageToken;
  do {
    const page = gmail_(() => Gmail.Users.Messages.list('me',
      { q: 'after:' + Math.floor(sinceMs / 1000) + ' -in:chats -in:drafts', maxResults: 500, pageToken: pageToken }));
    (page.messages || []).forEach(m => ids.add(m.threadId));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return ids;
}

function threadMessages_(thread) {
  return (thread.messages || [])
    .filter(m => (m.labelIds || []).indexOf('DRAFT') === -1)
    .map(m => {
      const headers = {};
      ((m.payload && m.payload.headers) || []).forEach(h => { headers[h.name.toLowerCase()] = h.value; });
      return {
        mine: (m.labelIds || []).indexOf('SENT') !== -1,
        date: new Date(Number(m.internalDate)),
        from: headers.from || '', subject: headers.subject || '',
        text: decodeEntities_(m.snippet || '').trim(), headers, threadId: thread.id
      };
    })
    .sort((a, b) => a.date - b.date);
}

/** who: "me", "them" (a person waiting for an answer) or "auto" (nothing to answer). */
function lastMessage_(thread) {
  const all = threadMessages_(thread);
  const m = all[all.length - 1];
  if (!m) return null;
  let who = 'them';
  if (m.mine) {
    who = 'me';
  } else {
    const automatic = /no.?reply|do.?not.?reply|notification|mailer|automated/i.test(m.from) ||
      m.headers['list-unsubscribe'] || /bulk|auto|list/i.test(m.headers.precedence || '') ||
      /^auto/i.test(m.headers['auto-submitted'] || '');
    const result = classify_(m.subject, m.text);
    const onlyConfirms = result && result.status === 'Applied' && m.text.indexOf('?') === -1;
    const conversation = all.some(x => x.mine) || m.text.indexOf('?') !== -1;
    if (automatic || onlyConfirms || !conversation) who = 'auto';
  }
  return { who, date: m.date, subject: m.subject, threadId: thread.id };
}

function applyTurns_(rows, turns, me) {
  rows.forEach(row => {
    const newest = row.threads.map(t => turns[t]).filter(Boolean)
      .reduce((a, b) => (!a || b.date > a.date ? b : a), null);
    if (!newest) return;
    const difference = newest.date.getTime() - time_(row.v[COL.last]);
    if (difference < -60000) return; // a newer email exists in another conversation
    if (row.v[COL.from] === 'todo' && difference < 60000) return; // you chose this yourself
    if (row.v[COL.from] === newest.who && difference < 60000) return; // nothing new
    row.v[COL.from] = newest.who;
    if (difference > 0) {
      row.v[COL.last] = newest.date;
      row.v[COL.subject] = newest.subject;
      row.v[COL.link] = link_(me, newest.threadId);
    }
    row.dirty = true;
  });
}

/** The last email, or the day you applied when there are no emails. */
function activity_(row) {
  return time_(row.v[COL.last]) || time_(row.v[COL.applied]);
}

/** Which list a job belongs to: you, waiting, follow, quiet or closed. */
function group_(row, now) {
  if (isClosed_(row)) return 'closed';
  const last = activity_(row);
  const handled = time_(row.v[COL.handled]);
  const from = row.v[COL.from];
  if (from === 'todo') return 'you';
  const needsYou = handled < last && from !== 'me' &&
    (from === 'them' || /^(?:Interview|Test task|Offer)$/.test(row.v[COL.status]));
  const days = (now - Math.max(last, handled)) / DAY_MS;
  if (needsYou && days <= YOUR_TURN_DAYS) return 'you';
  if (days <= FOLLOW_UP_DAYS) return 'waiting';
  return days <= QUIET_DAYS ? 'follow' : 'quiet';
}

// =====================================================================
// The app (Index.html calls these)
// =====================================================================

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('My job applications')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getJobs() {
  const { sheet } = withLock_(() => prepareSheets_(SpreadsheetApp.getActiveSpreadsheet()));
  const now = Date.now();
  return {
    jobs: readRows_(sheet).filter(r => r.v[COL.id]).map(r => job_(r, now)),
    statuses: STATUSES,
    diaryFrom: PropertiesService.getScriptProperties().getProperty('diaryFrom') || day_(new Date(now - 30 * DAY_MS))
  };
}

function refreshNow() {
  const message = updateTracker();
  return Object.assign(getJobs(), { message });
}

/** The latest emails for one job, read from Gmail when you open it. */
function getEmails(id) {
  const row = findRow_(SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET), id);
  const all = [];
  row.threads.filter(t => t[0] !== 's').slice(-6).forEach(t => {
    try {
      const single = t[0] === 'm' && t.slice(1);
      all.push(...threadMessages_(single
        ? { id: single, messages: [gmail_(() => Gmail.Users.Messages.get('me', single, THREAD_FIELDS))] }
        : gmail_(() => Gmail.Users.Threads.get('me', t, THREAD_FIELDS))));
    } catch (e) {
      console.error('Could not read conversation ' + t + ': ' + e);
    }
  });
  return all.sort((a, b) => b.date - a.date).slice(0, 20).map(m => ({
    mine: m.mine, date: day_(m.date), from: m.from.replace(/\s*<.*$/, '').replace(/"/g, '') || m.from,
    subject: m.subject, text: m.text
  }));
}

function saveJob(id, changes) {
  return editRow_(id, v => {
    ['company', 'role', 'notes'].forEach(k => {
      if (typeof changes[k] === 'string') v[COL[k]] = changes[k].trim().slice(0, 5000);
    });
    if (typeof changes.applied === 'string') v[COL.applied] = changes.applied ? date_(changes.applied) : '';
    if (changes.status && changes.status !== v[COL.status]) {
      if (STATUSES.indexOf(changes.status) === -1) throw new Error('Unknown status');
      v[COL.status] = changes.status;
      v[COL.since] = new Date();
    }
    if (changes.turn === 'you') { v[COL.from] = 'todo'; v[COL.handled] = ''; }
    if (changes.turn === 'them') {
      v[COL.handled] = new Date();
      if (v[COL.from] === 'todo') v[COL.from] = 'them';
    }
    if (changes.checked) v[COL.check] = '';
  });
}

function addJob(data) {
  const company = String(data.company || '').trim();
  if (!company) throw new Error('Write the company name first.');
  return withLock_(() => {
    const { sheet } = prepareSheets_(SpreadsheetApp.getActiveSpreadsheet());
    const v = HEADERS.map(() => '');
    const applied = data.applied ? date_(data.applied) : new Date();
    v[COL.company] = company;
    v[COL.role] = String(data.role || '').trim();
    v[COL.status] = 'Applied';
    v[COL.applied] = v[COL.last] = v[COL.since] = applied;
    v[COL.from] = 'me';
    v[COL.id] = Utilities.getUuid();
    const row = { v, threads: [], isNew: true, dirty: true };
    writeRows_(sheet, [row]);
    return job_(row, Date.now());
  });
}

function deleteJob(id) {
  withLock_(() => {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
    sheet.deleteRow(findRow_(sheet, id).rowNumber);
  });
  return id;
}

/** Remembers which status you have written in the Töötukassa diary. entries: [{ id, status }] */
function markDiary(entries) {
  return withLock_(() => {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
    const rows = readRows_(sheet);
    const changed = [];
    entries.forEach(e => {
      const row = rows.find(r => r.v[COL.id] === e.id);
      if (!row || (e.status && STATUSES.indexOf(e.status) === -1)) return;
      row.v[COL.diary] = e.status;
      row.dirty = true;
      changed.push(row);
    });
    writeRows_(sheet, rows);
    return changed.map(r => job_(r, Date.now()));
  });
}

function setDiaryFrom(day) {
  date_(day); // throws if it is not a date
  PropertiesService.getScriptProperties().setProperty('diaryFrom', day);
  return day;
}

function editRow_(id, change) {
  return withLock_(() => {
    const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
    const row = findRow_(sheet, id);
    change(row.v);
    row.dirty = true;
    writeRows_(sheet, [row]);
    return job_(row, Date.now());
  });
}

function findRow_(sheet, id) {
  const row = readRows_(sheet).find(r => id && r.v[COL.id] === id);
  if (!row) throw new Error('This job is no longer in the sheet. Reload the page.');
  return row;
}

function job_(r, now) {
  const v = r.v;
  const text = k => String(v[COL[k]]);
  return {
    id: text('id'), company: text('company'), role: text('role'), status: text('status') || 'Applied',
    notes: text('notes'), subject: text('subject'), link: text('link'), check: !!v[COL.check],
    applied: day_(v[COL.applied]), last: day_(v[COL.last]), since: day_(v[COL.since] || v[COL.last] || v[COL.applied]),
    days: Math.max(0, Math.floor((now - Math.max(activity_(r), time_(v[COL.handled]))) / DAY_MS)),
    from: text('from'), diary: text('diary'), group: group_(r, now)
  };
}

function day_(value) {
  return value instanceof Date ? Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd') : '';
}

function date_(text) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  if (!m) throw new Error('That date is not valid.');
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
}

// =====================================================================
// Reading Gmail
// =====================================================================

function findMessageIds_() {
  const age = ' newer_than:' + LOOKBACK_DAYS + 'd -in:chats -in:drafts';
  const queries = [
    '-from:me (' + INCOMING_WORDS.join(' OR ') + ')' + age,
    'from:me has:attachment (' + SENT_WORDS.join(' OR ') + ')' + age
  ];
  const found = new Map(); // id -> position, newest first within each query
  queries.forEach(q => {
    let pageToken;
    do {
      const page = gmail_(() => Gmail.Users.Messages.list('me', { q: q, maxResults: 500, pageToken: pageToken }));
      (page.messages || []).forEach(m => found.set(m.id, true));
      pageToken = page.nextPageToken;
    } while (pageToken);
  });
  // Gmail message IDs are hexadecimal and grow over time, so this sorts newest first.
  return [...found.keys()].sort((a, b) => b.length - a.length || (a < b ? 1 : a > b ? -1 : 0));
}

function parseMessage_(msg) {
  const header = name => {
    const h = (msg.payload.headers || []).find(x => x.name.toLowerCase() === name);
    return h ? h.value : '';
  };
  const parts = { plain: '', html: '', files: [] };
  collectParts_(msg.payload, parts);
  const body = parts.plain.trim().length > 40 ? parts.plain : (htmlToText_(parts.html) || parts.plain);
  return {
    id: msg.id,
    threadId: msg.threadId,
    date: new Date(Number(msg.internalDate)),
    sent: (msg.labelIds || []).indexOf('SENT') !== -1,
    from: header('from'),
    to: header('to'),
    subject: decodeEntities_(header('subject')),
    files: parts.files,
    body: tidy_(removeQuoted_(decodeEntities_(body || msg.snippet || ''))),
    // The same email in its other form, for when the first one leaves something out.
    other: tidy_(removeQuoted_(decodeEntities_(htmlToText_(parts.html)))) + '\n' + tidy_(decodeEntities_(msg.snippet || ''))
  };
}

/** Removes what you don't see in Gmail: link addresses such as [Tester](https://...), bold marks and padding. */
function tidy_(text) {
  return text
    .replace(/\[([^\[\]]*)\]\(\s*(?:https?|mailto):[^)]*\)/g, '$1')
    .replace(/<(?:https?|mailto):[^>]*>/g, '').replace(/\*\*|__/g, '')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n').trim();
}

function collectParts_(part, out) {
  if (part.filename) {
    out.files.push(part.filename);
  } else if (part.body && part.body.data) {
    if (part.mimeType === 'text/plain') out.plain += decode_(part.body.data) + '\n';
    if (part.mimeType === 'text/html') out.html += decode_(part.body.data) + '\n';
  }
  (part.parts || []).forEach(p => collectParts_(p, out));
}

function decode_(data) {
  // Apps Script usually hands over bytes here, but sometimes base64 text.
  const bytes = typeof data === 'string' ? Utilities.base64DecodeWebSafe(data) : data;
  return Utilities.newBlob(bytes).getDataAsString('UTF-8');
}

function htmlToText_(html) {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<blockquote[\s\S]*$/i, ' ')
    .replace(/\s+/g, ' ') // line breaks in the HTML source are not visible ones
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
}

/** Turns &nbsp; and similar codes into normal text. Some plain-text emails contain them too. */
function decodeEntities_(text) {
  return text
    .replace(/&(?:nbsp|#160|zwnj|#8203|#847);/gi, ' ').replace(/[\u00a0\u202f]/g, ' ').replace(/[\u00ad\u200b-\u200f\u034f\u2060\ufeff]/g, '')
    .replace(/&#39;|&rsquo;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/&auml;/g, 'ä').replace(/&ouml;/g, 'ö').replace(/&otilde;/g, 'õ').replace(/&uuml;/g, 'ü')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
}

/** Drops the earlier emails quoted under a reply. */
function removeQuoted_(text) {
  const lines = text.replace(/\r/g, '').replace(/[’‘]/g, "'").split('\n');
  const cut = lines.findIndex((line, i) => i > 0 && (
    /^\s*(?:On|Kuupäev|Kontakt) .{5,}(?:wrote|kirjutas).{0,60}:?\s*$/i.test(line) ||
    /(?:wrote|kirjutas)(?: \S+){0,6}\s*(?:\(.*\))?:\s*$/i.test(line) ||
    /^\s*-{2,}\s*(?:Original Message|Algne kiri|Forwarded message)/i.test(line)));
  return (cut === -1 ? lines : lines.slice(0, cut)).filter(l => !/^\s*>/.test(l)).join('\n');
}

// =====================================================================
// Understanding an email
// =====================================================================

/** Returns null when the email is not about one of your applications. */
function analyse_(mail) {
  const site = jobSiteApplication_(mail);
  if (site) {
    return {
      status: 'Applied', company: site.company, role: site.role, unsure: !site.role, names: [],
      date: mail.date, subject: mail.subject, text: mail.subject + '\n' + mail.body,
      // Gmail groups these confirmations together although each is a different job,
      // so every email counts on its own. "m" marks a message ID.
      threadId: 'm' + mail.id, grouped: mail.threadId
    };
  }
  let status;
  let unsure = false;
  if (mail.sent) {
    const hasCv = mail.files.some(f => /(?:^|[^a-z])(?:cv|resume|elulookirjeldus)(?:[^a-z]|$)/i.test(f));
    const looksLikeApplication = /kandideeri|applying for|apply for|application for|job application/i
      .test(mail.subject + '\n' + mail.body);
    if (!hasCv && !looksLikeApplication) return null;
    status = 'Applied';
    unsure = !looksLikeApplication;
  } else {
    if (NOISE_FROM.test(mail.from) || NOISE_SUBJECT.test(mail.subject)) return null;
    const result = classify_(mail.subject, mail.body);
    if (!result) return null;
    status = result.status;
    unsure = result.unsure;
  }
  const onSite = !mail.sent && JOB_SITE.test(mail.from);
  const answer = onSite && jobSiteAnswer_(mail);
  const company = (answer && answer.company) || findCompany_(mail) || findCompany_(Object.assign({}, mail, { body: mail.other }));
  const address = /@([^>\s]+)/.exec(mail.from);
  return {
    status, company,
    role: withoutCompany_((answer && answer.role) || findRole_(mail.subject, mail.body) || findRole_('', mail.other), company),
    unsure: unsure || !company,
    names: [mail.subject].concat(mail.body.slice(0, 1500).split('\n')).map(companyFromText_)
      .concat(address ? domainName_(address[1]) : '', address && /energia\.ee/i.test(address[1]) ? 'Energia' : '',
        companyFromSignature_(mail), mail.from.replace(/<.*$/, '').replace(/"/g, '').trim()).filter(Boolean),
    mixed: !mail.sent && MANY_EMPLOYERS.test(mail.from), // one sender for many employers // what earlier rules may have used
    date: mail.date, subject: mail.subject,
    threadId: onSite ? 'm' + mail.id : mail.threadId, grouped: onSite ? mail.threadId : undefined,
    text: mail.subject + '\n' + mail.body
  };
}

const JOB_SITE = /@(?:[a-z0-9-]+\.)*(?:cv|cvkeskus)\.ee\b/i;
const MANY_EMPLOYERS = /@(?:[a-z0-9-]+\.)*(?:teamdash|recrur|dvinci-easy|50skills|talendipank)\.[a-z]+/i;

/** An employer's answer sent through CV Keskus does name the employer and the job. */
function jobSiteAnswer_(mail) {
  for (const body of [mail.body, mail.other]) {
    const m = /kandideerimast tööandja (.{2,100}?) poolt korraldatud ametikoha (.{2,200}?)(?: \(?https?:\S*)? konkursil/i.exec(body.replace(/\s+/g, ' '));
    if (m) return { company: m[1].trim(), role: cleanRole_(m[2]).slice(0, 100) };
  }
  return null;
}

/** Confirmations from CV.ee and CV Keskus. CV Keskus does not say which company it is. */
function jobSiteApplication_(mail) {
  if (mail.sent || !JOB_SITE.test(mail.from)) return null;
  return jobSiteText_(mail.body) || jobSiteText_(mail.other);
}

function jobSiteText_(body) {
  const text = body.replace(/\s+/g, ' ');
  const named = /Sinu kandideerimine (.{2,100}?) kuulutusele ["„“”](.{2,150}?)["“”] toimus/i.exec(text) ||
    /successfully applied to (.{2,100}?) position ["„“”](.{2,150}?)["“”]/i.exec(text);
  if (named) return { company: named[1].trim(), role: cleanRole_(named[2]).slice(0, 100) };
  const roleOnly = /kandideerisid ametikohale (.{2,200}?)[.\s]*Soovime Sulle edu/i.exec(text);
  return roleOnly ? { company: '', role: cleanRole_(roleOnly[1]).slice(0, 100) } : null;
}

function classify_(subject, body) {
  // Join wrapped lines, then look at one sentence at a time.
  const sentences = [subject].concat(
    body.slice(0, 8000).replace(/([^\n])\n(?!\n)/g, '$1 ').split(/[.!?]\s+|\n+/)
  ).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const says = status => sentences.some(s => RULES[status].some(rule => {
    const m = rule.exec(s);
    return m && !CONDITIONAL.test(s.slice(0, m.index + 1));
  }));

  if (/\b(?:rejection|rejected|unsuccessful)\b/i.test(subject)) return { status: 'Rejected', unsure: false };
  if (says('Rejected')) return { status: 'Rejected', unsure: false };
  const weakRejection = sentences.some(s => WEAK_REJECTION.test(s));
  if (says('Offer')) return { status: 'Offer', unsure: true }; // important, so always check it
  for (const status of ['Interview', 'Test task', 'Applied']) {
    if (says(status)) {
      // "Thank you for applying. Unfortunately..." is nearly always a rejection.
      if (status === 'Applied' && weakRejection) return { status: 'Rejected', unsure: true };
      return { status, unsure: weakRejection };
    }
  }
  return null;
}

const NAME = "([A-ZÄÖÕÜŠŽ0-9][\\wÄÖÕÜŠŽäöõüšž&+.'-]*(?: (?:[A-ZÄÖÕÜŠŽ0-9&][\\wÄÖÕÜŠŽäöõüšž&+.'-]*|of|and|ja)){0,4})";

function findCompany_(mail) {
  const address = mail.sent ? mail.to.split(/,(?=[^,]*@)/)[0] : mail.from;
  const email = (/<([^>]+)>/.exec(address) || [null, address])[1].trim().toLowerCase();
  const domain = email.split('@')[1] || '';

  const shared = SHARED_DOMAINS.test(domain);
  const personal = /@(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|mail|online)\.[a-z]{2,3}(?:\.[a-z]{2})?$/.test(email);
  if (!mail.sent && MANY_EMPLOYERS.test(mail.from) && !/@[^>]*50skills/i.test(mail.from)) { // the sender name is a person
    const text = mail.body.replace(/\s+/g, ' ');
    const named = new RegExp('[Kk]andideeri\\S* (?:tööandja )?' + NAME + ' poolt korraldatud').exec(text) ||
      new RegExp('ettevõttes ' + NAME).exec(text) ||
      /huvi eest ([A-ZÄÖÕÜ].{1,60}? (?:AS|OÜ|SA))(?= )/.exec(text) ||
      new RegExp('(?:role|position) at ' + NAME).exec(text);
    if (named) return cleanCompany_(named[1]);
    if (/talendipank/i.test(domain)) return cleanCompany_(address.replace(/<.*$/, '').replace(/"/g, '').split(', ').pop());
    const own = /([a-z0-9-]+)\.dvinci-easy\./.exec(domain);
    const signed = own ? own[1].charAt(0).toUpperCase() + own[1].slice(1) : companyFromSignature_(mail);
    if (signed) return signed;
  } else if (shared && !mail.sent && !personal) { // recruiting systems put the company in the sender name
    const display = companyFromSender_(address.replace(/<.*$/, '').replace(/"/g, ''), mail.subject + '\n' + mail.body);
    if (display && !/linkedin|indeed|cv\.ee|cvkeskus|cv keskus|glassdoor|calendly|no.?reply|^info$|@/i.test(display)) return display;
  }
  const bySubject = companyFromText_(mail.subject);
  if (bySubject) return bySubject;

  if (domain && !shared) return domain === 'energia.ee' ? 'Enefit' : domainName_(domain);

  for (const line of mail.body.slice(0, 1500).split('\n')) {
    const c = companyFromText_(line);
    if (c) return c;
  }
  for (const line of mail.body.slice(0, 6000).split('\n').map(l => l.trim())) {
    const m = MENTION.exec(line);
    if (m) return cleanCompany_(m[1]);
    if (line.length < 60 && TEAM.test(line) && cleanCompany_(line)) return cleanCompany_(line); // "ESTO Recruitment Team"
  }
  return mail.sent ? '' : companyFromSignature_(mail);
}

/** "hr.bolt.eu" -> "Bolt" */
function domainName_(domain) {
  const parts = domain.toLowerCase().split('.');
  const twoPart = parts.length > 2 && /^(?:co|com|org|gov)$/.test(parts[parts.length - 2]);
  const name = parts[parts.length - (twoPart ? 3 : 2)] || '';
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The employer's own address under the email, such as "jane@example.ee" or "example.ee". */
function companyFromSignature_(mail) {
  const body = mail.body.slice(0, 5000);
  const found = (body.match(/[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) || []).map(a => a.split('@')[1])
    .concat((body.match(/^(?:https?:\/\/)?(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)?\.(?:ee|eu|com|lv|lt|fi|io)\/?$/gim) || [])
      .map(a => a.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '')))
    .filter(d => !SHARED_DOMAINS.test(d) && !/(?:facebook|instagram|youtube|twitter|tiktok|alma)/i.test(d));
  if (!found.length) return '';
  const name = domainName_(found[0]);
  // Use the spelling from the email: "Taltech" -> "TalTech".
  const asWritten = new RegExp('(?:^|[\\s("])(' + name.replace(/[^\w]/g, '.') + ')', 'gi');
  for (let m = asWritten.exec(mail.body); m; m = asWritten.exec(mail.body)) if (/^[A-ZÄÖÕÜ]/.test(m[1])) return m[1];
  return name;
}

// Sentences such as "Your application to Junior Developer at Bolt".
const COMPANY_PATTERNS = [
  new RegExp('application was sent to ' + NAME),
  new RegExp('(?:application|applying|applied|interview)\\b.* (?:at|with|@) (?![0-9])' + NAME),
  new RegExp('(?:[Tt]hank you|[Tt]hanks) for applying to ' + NAME),
  new RegExp('interest in (?:joining |working at )?' + NAME + '(?! (?:position|role|here))')
];
function companyFromText_(text) {
  for (const p of COMPANY_PATTERNS) {
    const m = p.exec(text);
    if (m) return cleanCompany_(m[1]);
  }
  return '';
}

const MENTION = new RegExp('(?:role|position|opportunit(?:y|ies)|career|application) (?:at|with) ' + NAME);
const TEAM = /(?:recruitment|recruiting|hiring|talent|talent acquisition|people|hr) team[,.]?$|värbamistiim$|personaliosakond$/i;

/** "Mari Maasikas - ESTO" is a person and a company: keep the part the email mentions most. */
function companyFromSender_(name, text) {
  const parts = name.split(/\s+[-–—|·]\s+|\s+(?:at|from|via)\s+|\s*\/\s*/i).map(cleanCompany_).filter(Boolean);
  const count = part => text.toLowerCase().split(part.toLowerCase()).length;
  return parts.reduce((best, part) => (best && count(best) > count(part) ? best : part), '');
}

function cleanCompany_(name) {
  const once = cleanCompanyOnce_(name);
  return once === name ? once : cleanCompany_(once); // "Telia Talent Acquisition Team" needs two rounds
}

function cleanCompanyOnce_(name) {
  return name.trim().replace(/([\wÄÖÕÜäöõü]{2,})\. .*$/, '$1') // "DPD. We" ran into the next sentence
    .replace(/^.* (?:from|at|via) /i, '').replace(/^the (?=.* team$)/i, '')
    .replace(/[\s,|-]*(?:värbamistiim|personalitiim|hiring team|recruiting team|recruitment team|talent acquisition|talent team|people team|people (?:&|and) culture|hr team|recruiting|recruitment|careers?|talent|jobs|hiring|team|värbamine|personaliosakond|HR)$/i, '')
    .replace(/[\s.,!:;-]+$/, '').trim();
}

function findRole_(subject, body) {
  const patterns = [
    /korraldatud konkursil (\S.*?) (?:positsioonile|ametikohale)/i,
    /application: \[#\d+\] (.+)$/i,
    /(?:your )?application (?:for|to) (?:the )?(?:position of |role of )?(.+?)(?= (?:at|with|position|role)(?:\s|$)|\s[-–|]\s|[.!,]|$)/i,
    /(?:applying|applied) (?:for|to) (?:the )?(?:position of |role of )?(.+?)(?= (?:at|with|position|role)(?:\s|$)|\s[-–|]\s|[.!,]|$)/i,
    /\bfor (?:the|our) (?:position of |role of )?((?:\S+ ){1,7}?)(?:role|position|vacancy)\b/i,
    /kandideeri\S*(?: ametikohale)?\s*[:–-]\s*(.+?)(?=\s[-–|]\s|[.!,]|$)/i,
    /kandideeri\S* (?:\S+ )?(.+?) (?:ametikohale|positsioonile|kohale)/i,
    /(?:ametikoha|praktikakoha|töökoha|positsiooni)(?:le|ga)?\s*[:–-]?\s*["„“](.+?)["”“]/i,
    /interest in (?:the |our )?(?:position of |role of )?(.+?)(?= (?:position|role|here|at)\b)/i,
    /position of (.+?)(?= (?:at|in|with)\b|[.,!]|$)/i,
    /for the position: (.+?)(?:[.]|$)/i,
    /kandideeri\S* ametikohale (.+?)(?=[:.!,]|$)/i,
    /(?:positsioonile|ametikohale)\s*:\s*(.+?)\s*(?:[.]|$)/i,
    /huvi (?:eest )?(.+?) roll/i,
    /application for the position (.+?)(?= and |[.,]|$)/i,
    /kandideerinud (.+?) praktikakohale/i,
    /kandideerimise eest positsioonile (.+?)(?:[!.]|$)/i,
    /apply for (?:the )?(?!position)(.+?)(?= (?:position|role)\b)/i,
    /review your application for (.+?)(?: shortly|[.,]|$)/i,
    /(?:kandideerinud|osalete|osaled|osalesite|osalesid) (?:meie )?(.+?) (?:konkurs|ametikoh|positsioon)/i,
    /(?:we got your application|application confirmation)[:\s-]*(.+)$/i
  ];
  const start = body.slice(0, 2500);
  // LinkedIn puts the job title on the line after "Your application was sent to ...".
  const lines = start.split('\n').map(l => l.trim()).filter(Boolean);
  const sentTo = lines.findIndex((l, i) => /application was sent to /i.test(l) && lines[i + 1] &&
    lines[i + 1].length <= 80 && ROLE_WORD.test(lines[i + 1]) && !/application was sent/i.test(lines[i + 1]));
  if (sentTo !== -1) return cleanRole_(lines[sentTo + 1]);
  // Second round: the same text with wrapped lines joined.
  const sources = [subject].concat(start.split('\n'), start.replace(/([^\n])\n(?!\n)/g, '$1 ').split('\n'));
  for (const text of sources) {
    for (const p of patterns) {
      const m = p.exec(text.replace(/\s+/g, ' '));
      if (!m) continue;
      const role = cleanRole_(m[1]);
      if (role.length >= 3 && role.length <= 80 && ROLE_WORD.test(role)) return role;
    }
  }
  return '';
}
function cleanRole_(role) {
  return decodeEntities_(role).replace(/\s+/g, ' ').replace(/^["„“\s]+|["”“\s]+$/g, '')
    .replace(/\[([^\[\]]*)\]\(\s*https?:[^)]*\)/g, '$1').replace(/\*\*/g, '').replace(/\s*\(?https?:\S*$/, '')
    .replace(/^(?:otsime )?oma meeskonda /i, '').replace(/ shortly$| and (?:we )?will .*$/i, '').replace(/[!\s]+$/, '')
    .replace(/^(?:the )?(?:role|position) (?:of |as )?/i, '').replace(/ at [A-ZÄÖÕÜŠŽ].*$/, '')
    .replace(/ (?:role|position|vacancy)$/i, '').trim();
}

/** "Bigbanki Pangatarkvara kasutajatoe spetsialist" -> "Pangatarkvara kasutajatoe spetsialist" */
function withoutCompany_(role, company) {
  const first = String(company).toLowerCase();
  const word = role.split(' ')[0].toLowerCase();
  return first.length > 2 && role.indexOf(' ') > 0 && word.indexOf(first) === 0 && word.length <= first.length + 2
    ? role.slice(word.length + 1) : role;
}

/** "IT-spetsialisti" and "IT spetsialist" are the same job. */
function roleKey_(role) {
  return String(role).toLowerCase().replace(/\((?:[mfdwnx]\/?)+\)/g, '').replace(/[^a-z0-9äöõüšžа-я]/g, '')
    .replace(/praktikandi$/, 'praktikant').replace(/i$/, '');
}

// Only accept text that looks like a job title, otherwise leave the cell empty.
const ROLE_WORD = /develop|engineer|program|analyst|design|test|\bqa\b|devops|intern|junior|senior|specialist|manager|support|admin|consultant|architect|assistant|trainee|lead|arenda|insener|analüüti|disain|tester|praktika|spetsialist|juht|tugi|administraator|konsultant|assistent|tarkvara|presenter|operat|operaator|teenindaja|technician|tehnik|testi|turvalisus|officer|vanem|\bkokk\b|logisti/i;

// =====================================================================
// Updating the table
// =====================================================================

const PLATFORM_NAMES = /^(?:Teamdash|Recrur|Dvinci-easy|50skills|Talendipank)$/;

function applyToRows_(rows, info, me) {
  let row = rows.find(r => r.threads.indexOf(info.threadId) !== -1);
  let ambiguous = false;
  let split = false;
  if (info.mixed && info.reread && info.company) {
    // Earlier rules took the recruiting system for the employer, so one row could hold several employers.
    rows.loose = rows.loose || new Set();
    if (row && PLATFORM_NAMES.test(row.v[COL.company])) {
      row.threads.filter(t => t !== info.threadId).forEach(t => rows.loose.add(t));
      if (row.threads.length > 1) {
        row.threads = [info.threadId];
        row.v[COL.role] = '';
        row.v[COL.status] = info.status;
        row.v[COL.applied] = info.status === 'Applied' ? info.date : '';
        row.v[COL.last] = row.v[COL.since] = info.date;
        row.v[COL.subject] = info.subject;
        row.v[COL.link] = link_(me, info.threadId);
        row.v[COL.check] = '';
      }
      row.v[COL.company] = info.company;
    }
    split = !row && rows.loose.has(info.threadId);
  }
  if (!row && info.grouped) {
    // Earlier versions kept a whole group of confirmations in one row. The first email takes
    // over that row ("s" marks it as split) and the others get a row of their own.
    split = Boolean(info.company || info.role || info.status !== 'Applied') && rows.some(r => r.threads.indexOf(info.grouped) !== -1 || r.threads.indexOf('s' + info.grouped) !== -1);
    const group = rows.find(r => r.threads.indexOf(info.grouped) !== -1 &&
      (!r.v[COL.company] || !info.company || companyKey_(r.v[COL.company]) === companyKey_(info.company)) &&
      (!r.v[COL.role] || roleKey_(r.v[COL.role]) === roleKey_(info.role)));
    if (group) {
      row = group;
      row.threads = row.threads.filter(t => t !== info.grouped);
      if (!row.threads.some(t => /^[0-9a-f]/.test(t))) { // nothing else in this row: use this email's own date
        row.v[COL.applied] = info.status === 'Applied' ? info.date : '';
        row.v[COL.last] = info.date;
        row.v[COL.subject] = info.subject;
        row.v[COL.link] = link_(me, info.threadId);
        if (row.v[COL.status] === info.status) row.v[COL.since] = info.date;
      }
      row.threads.push('s' + info.grouped, info.threadId);
      if (info.role) row.v[COL.check] = '';
    }
  }
  if (!row && info.company) {
    const key = companyKey_(info.company);
    const same = rows.filter(r => companyKey_(r.v[COL.company]) === key);
    const role = roleKey_(info.role);
    if (role) {
      row = same.find(r => roleKey_(r.v[COL.role]) === role) || same.find(r => !r.v[COL.role]);
    } else if (same.length) {
      const open = same.filter(r => !isClosed_(r));
      row = (info.status === 'Rejected' && open.length ? open : same).reduce((a, b) => (time_(b.v[COL.last]) >= time_(a.v[COL.last]) ? b : a));
      ambiguous = same.length > 1;
    }
    // Applying again after a closed application starts a new row.
    if (row && info.status === 'Applied' && /^(?:Rejected|Withdrawn)$/.test(row.v[COL.status]) &&
        info.date - time_(row.v[COL.last]) > 14 * DAY_MS) row = null;
  }
  // One side does not name the company (CV Keskus, or an answer sent through CV.ee):
  // the same job title within four months is a good guess.
  if (!row && info.role && (info.status !== 'Applied' || (info.company && !info.grouped))) {
    const alike = rows.filter(r => !isClosed_(r) && roleKey_(r.v[COL.role]) === roleKey_(info.role) &&
      (!info.company || !r.v[COL.company]) &&
      info.date - activity_(r) > -DAY_MS && info.date - activity_(r) < 120 * DAY_MS);
    if (alike.length && (info.company || alike.length === 1)) {
      row = alike.reduce((a, b) => (activity_(b) > activity_(a) ? b : a));
      ambiguous = alike.length > 1 || !(info.grouped && info.company);
    }
  }

  if (!row && info.grouped && !info.company && info.role && info.status === 'Applied') {
    row = rows.find(r => r.v[COL.company] && roleKey_(r.v[COL.role]) === roleKey_(info.role) && !r.threads.some(t => t[0] === 'm') &&
      r.v[COL.applied] instanceof Date && Math.abs(r.v[COL.applied] - info.date) < DAY_MS);
  }

  const link = link_(me, info.threadId);
  if (!row) {
    // This email was read before and has no row now, so you probably removed it.
    // A rejection is the exception: earlier rules missed many of those.
    if (info.reread && !split && info.status !== 'Rejected') return;
    if (info.reread && !split) info.unsure = true;
    const v = HEADERS.map(() => '');
    v[COL.company] = info.company;
    v[COL.role] = info.role;
    v[COL.status] = info.status;
    v[COL.applied] = info.status === 'Applied' ? info.date : '';
    v[COL.last] = info.date;
    v[COL.check] = info.unsure ? 'Check' : '';
    v[COL.subject] = info.subject;
    v[COL.link] = link;
    v[COL.since] = info.date;
    v[COL.id] = Utilities.getUuid();
    rows.push({ v, threads: [info.threadId], isNew: true, dirty: true });
    return;
  }

  // Never overwrites a company, role, date or note that is already filled in.
  row.dirty = true;
  if (info.reread && info.company) {
    const current = String(row.v[COL.company]);
    if (!current && !info.unsure) row.v[COL.check] = ''; // the missing company was the question
    // Repairs names that came from the sender, such as "Mari Maasikas - ESTO".
    if (current !== info.company && (info.names.indexOf(current) !== -1 ||
        companyFromSender_(current, info.text) === info.company)) row.v[COL.company] = info.company;
  }
  if (!row.v[COL.company]) row.v[COL.company] = info.company;
  const oldRole = String(row.v[COL.role]);
  if (!oldRole || (info.reread && /^[a-zäöõü]+$/.test(oldRole) && roleKey_(info.role) !== roleKey_(oldRole) &&
      roleKey_(info.role).endsWith(roleKey_(oldRole)))) row.v[COL.role] = info.role; // "spetsialisti" -> "IT spetsialist"
  if (row.threads.indexOf(info.threadId) === -1) row.threads.push(info.threadId);

  const old = row.v[COL.status];
  let check = info.unsure || ambiguous;
  if (info.date.getTime() < time_(row.v[COL.since])) {
    check = false; // an older email never undoes a newer status, including one you set yourself
  } else if (info.status === 'Rejected') {
    if (old === 'Offer') check = true;
    else if (old !== 'Withdrawn') row.v[COL.status] = 'Rejected';
  } else if (old in RANK) {
    if (RANK[info.status] > RANK[old]) row.v[COL.status] = info.status;
  } else if (!old) {
    row.v[COL.status] = info.status;
  } else if (info.status !== 'Applied') {
    check = true; // good news after "Rejected" or "Withdrawn": you decide
  }
  if (row.v[COL.status] !== old) row.v[COL.since] = info.date;
  if (check && (!info.reread || row.v[COL.status] !== old)) row.v[COL.check] = 'Check';
  if (info.date >= time_(row.v[COL.last])) {
    row.v[COL.last] = info.date;
    row.v[COL.subject] = info.subject;
    row.v[COL.link] = link;
  }
}

/** Joins rows that turn out to be the same application, once names are repaired. */
function mergeDuplicates_(rows) {
  rows.forEach((a, i) => {
    if (a.gone || !a.v[COL.role]) return;
    // Job sites often leave out the company: in the answer (CV.ee) or in the confirmation (CV Keskus).
    const sameCompany = b => {
      if (a.v[COL.company] && b.v[COL.company]) return companyKey_(a.v[COL.company]) === companyKey_(b.v[COL.company]);
      const [named, nameless] = a.v[COL.company] ? [a, b] : [b, a];
      if (!named.v[COL.company]) return false;
      if (nameless.v[COL.status] !== 'Applied') return true;
      // A nameless application belongs to an answer that came later and has no application of its own.
      const applied = named.v[COL.applied];
      if (named.v[COL.status] === 'Applied') { // confirmed by both the job site and the employer
        return applied instanceof Date && Math.abs(applied - activity_(nameless)) < DAY_MS && !named.threads.some(t => t[0] === 'm');
      }
      return named.v[COL.status] !== 'Applied' && activity_(named) - activity_(nameless) > -DAY_MS &&
        (!(applied instanceof Date) || Math.abs(applied - activity_(nameless)) < 3 * DAY_MS);
    };
    rows.slice(i + 1).forEach(b => {
      if (a.gone || b.gone || !sameCompany(b) ||
          roleKey_(a.v[COL.role]) !== roleKey_(b.v[COL.role])) return;
      const [older, newer] = activity_(a) <= activity_(b) ? [a, b] : [b, a];
      const gap = (activity_(newer) - activity_(older)) / DAY_MS;
      if (gap > 90 || (isClosed_(a) && isClosed_(b)) || (isClosed_(older) && gap > 14)) return; // separate applications
      const statusFrom = isClosed_(newer) || !(RANK[older.v[COL.status]] > RANK[newer.v[COL.status]]) ? newer : older;
      const applied = [a, b].map(r => r.v[COL.applied]).filter(d => d instanceof Date).sort((x, y) => x - y)[0];
      const notes = [...new Set([a, b].map(r => String(r.v[COL.notes])).filter(Boolean))].join('\n');
      const v = newer.v.slice();
      v[COL.company] = newer.v[COL.company] || older.v[COL.company];
      v[COL.status] = statusFrom.v[COL.status];
      v[COL.since] = statusFrom.v[COL.since];
      v[COL.applied] = applied || '';
      v[COL.notes] = notes;
      v[COL.check] = a.v[COL.check] || b.v[COL.check];
      v[COL.diary] = newer.v[COL.diary] || older.v[COL.diary];
      const keep = a.isNew && !b.isNew ? b : a;
      const drop = keep === a ? b : a;
      v[COL.id] = keep.v[COL.id];
      keep.v = v;
      keep.threads = [...new Set(a.threads.concat(b.threads))];
      keep.dirty = true;
      drop.gone = true;
    });
  });
}

function link_(me, threadId) {
  return 'https://mail.google.com/mail/?authuser=' + encodeURIComponent(me) + '#all/' + threadId.replace(/^m/, '');
}

function companyKey_(name) {
  return String(name).toLowerCase()
    .replace(/(?:^|\s)(?:oü|as|ltd|llc|inc|gmbh|ab|oy|eesti|estonia)(?=$|[\s.,])/g, ' ')
    .replace(/[^a-z0-9äöõüšž]/g, '');
}

function time_(value) {
  return value instanceof Date ? value.getTime() : 0;
}

/** Stops text from an email being run as a spreadsheet formula. */
function safe_(value) {
  return typeof value === 'string' && /^[=+\-@']/.test(value) ? "'" + value : value;
}

// =====================================================================
// Sheet helpers
// =====================================================================

function prepareSheets_(ss) {
  let sheet = ss.getSheetByName(SHEET);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET, 0);
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold').setBackground('#e8eaed');
    sheet.setFrozenRows(1);
    [160, 200, 100, 95, 95, 85, 70, 280, 120, 240].forEach((w, i) => sheet.setColumnWidth(i + 1, w));

    const body = sheet.getRange(2, 1, sheet.getMaxRows() - 1, HEADERS.length);
    const status = sheet.getRange(2, COL.status + 1, sheet.getMaxRows() - 1, 1);
    status.setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(STATUSES, true).build());
    const colour = (text, hex) => SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo(text).setBackground(hex).setRanges([status]).build();
    sheet.setConditionalFormatRules([
      colour('Interview', '#cfe2ff'), colour('Test task', '#e2d9f3'), colour('Offer', '#c6efce'),
      colour('Rejected', '#f4cccc'),
      SpreadsheetApp.newConditionalFormatRule() // multiplication avoids , and ; differences between countries
        .whenFormulaSatisfied('=($C2="Applied")*($F2>' + FOLLOW_UP_DAYS + ')')
        .setBackground('#fff2cc').setRanges([body]).build()
    ]);
  }
  if (sheet.getRange(1, HEADERS.length).getValues()[0][0] !== HEADERS[HEADERS.length - 1]) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]); // adds the app's columns to an older sheet
    sheet.hideColumns(COL.threads + 1, HEADERS.length - COL.threads);
  }
  // Every job needs its own ID, also rows you type in or copy yourself.
  const seen = new Set();
  readRows_(sheet).forEach(r => {
    if (!r.v[COL.company] && !r.v[COL.role] && !r.v[COL.subject]) return;
    if (!r.v[COL.id] || seen.has(r.v[COL.id])) {
      r.v[COL.id] = Utilities.getUuid();
      sheet.getRange(r.rowNumber, COL.id + 1).setValue(r.v[COL.id]);
    }
    seen.add(r.v[COL.id]);
  });

  let done = ss.getSheetByName(DONE_SHEET);
  if (!done) {
    done = ss.insertSheet(DONE_SHEET);
    done.getRange('A:A').setNumberFormat('@'); // keep IDs as text
    done.getRange(1, 1).setValue('Message ID (do not delete)');
    done.hideSheet();
  }
  return { sheet, done };
}

function readColumn_(sheet, column) {
  const n = sheet.getLastRow() - 1;
  return n > 0 ? sheet.getRange(2, column, n, 1).getValues().map(r => String(r[0])).filter(Boolean) : [];
}

/** Moves the list of read emails to column B, so they are all read once more. */
function startReread_(done) {
  const ids = [...new Set(readColumn_(done, 1).concat(readColumn_(done, 2)))];
  if (!ids.length) return;
  done.getRange('B:B').setNumberFormat('@');
  done.getRange(1, 2).setValue('Read with earlier rules');
  // Covers every old line, so no email stays marked as read further down.
  const lines = Math.max(ids.length, done.getLastRow() - 1);
  done.getRange(2, 1, lines, 2).setValues(Array.from({ length: lines }, (_, i) => ['', ids[i] || '']));
}

function readRows_(sheet) {
  const n = sheet.getLastRow() - 1;
  if (n < 1) return [];
  return sheet.getRange(2, 1, n, HEADERS.length).getValues().map((v, i) => ({
    v, rowNumber: i + 2, threads: String(v[COL.threads]).split(' ').filter(t => t && t !== 't')
  }));
}

function writeRows_(sheet, rows) {
  let next = sheet.getLastRow() + 1;
  rows.filter(r => r.dirty).forEach(r => {
    const n = r.rowNumber || next++;
    const values = r.v.map(safe_);
    values[COL.days] = '=TODAY()-E' + n;
    values[COL.threads] = 't ' + r.threads.join(' '); // the "t" keeps IDs as text
    if (n > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), 50);
    sheet.getRange(n, 1, 1, HEADERS.length).setValues([values]);
    sheet.getRange(n, COL.applied + 1, 1, 2).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(n, COL.days + 1).setNumberFormat('0');
    r.rowNumber = n;
  });
}
