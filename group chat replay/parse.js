// Turns a conversation file (JSON, or an exported chat .txt) into a timed list of events.
const ChatFile = (() => {
  const COLORS = ['#0f6b78', '#8a4b08', '#5b4bb0', '#a02c5d', '#2f6b34', '#44546a', '#7a3b2e'];
  const TYPES = ['message', 'typing', 'reaction', 'join', 'leave', 'remove', 'rename', 'system'];
  const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' && +v >= 0 ? +v : d);
  const guess = s => Math.min(6, Math.max(1, s.length / 14));

  function parse(text) {
    text = String(text).replace(/^\uFEFF/, '').trim();
    if (!text) throw Error('There is nothing to load yet.');
    let j;
    if (text[0] === '{') {
      try { j = JSON.parse(text); } catch (e) { throw Error('This JSON has a syntax error: ' + e.message); }
    } else j = fromExport(text);
    return normal(j);
  }

  // "[23.12.26, 19:15:02] Name: text" and "23.12.26, 19:15 - Name: text"; day-first unless the numbers rule it out.
  function fromExport(text) {
    const re = /^\u200e?\[?(\d{1,4})[./-](\d{1,2})[./-](\d{1,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?\]?\s*(?:-\s)?\u200e?(.*)$/i;
    const rows = [];
    for (const line of text.replace(/[\u202f\u00a0]/g, ' ').split(/\r?\n/)) {
      const m = line.match(re);
      if (m) rows.push(m); else if (rows.length) rows[rows.length - 1][8] += '\n' + line;
    }
    if (!rows.length) throw Error('This is neither JSON nor an exported chat I can read.');
    const monthFirst = rows.some(r => +r[2] > 12);
    const events = rows.map(r => {
      let [a, b, c, h] = [+r[1], +r[2], +r[3], +r[4]], y, mo, d;
      if (a > 31) [y, mo, d] = [a, b, c]; else [y, mo, d] = monthFirst ? [c, a, b] : [c, b, a];
      if (y < 100) y += 2000;
      if (r[7]) h = h % 12 + (/^p/i.test(r[7]) ? 12 : 0);
      const at = new Date(y, mo - 1, d, h, +r[5], +(r[6] || 0)), s = r[8].trim();
      const msg = s.match(/^([^:\n]{1,60}):\s([\s\S]*)$/);
      let k;
      if (msg) return { type: 'message', from: msg[1].trim(), text: msg[2].replace(/\u200e/g, ''), at };
      if ((k = s.match(/^(.+?) added (.+?)\.?$/)) || (k = s.match(/^(.+?) hat (.+?) hinzugefügt\.?$/))) return { type: 'join', by: k[1], who: k[2], at };
      if ((k = s.match(/^(.+?) (?:left|hat die Gruppe verlassen)\.?$/))) return { type: 'leave', who: k[1], at };
      return { type: 'system', text: s, at };
    });
    const joined = new Set(events.filter(e => e.type === 'join').map(e => e.who));
    const members = [...new Set(events.filter(e => e.type === 'message').map(e => e.from))].filter(n => !joined.has(n));
    return { title: 'Imported chat', members, events, estimate: true };
  }

  function normal(j) {
    if (!Array.isArray(j.events) || !j.events.length) throw Error('The file needs an "events" list with at least one entry.');
    const people = Object.create(null);
    const add = (id, p = {}) => {
      if (id == null || id === '') return;
      id = String(id);
      people[id] ??= { id, name: String(p.name || id), color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : COLORS[Object.keys(people).length % COLORS.length] };
      return id;
    };
    const list = Array.isArray(j.participants) ? j.participants : Object.entries(j.participants || {}).map(([id, p]) => ({ id, ...p }));
    list.forEach(p => add(p.id ?? p.name, p));
    let clock = new Date(j.start || j.events[0].at || Date.now());
    if (isNaN(clock)) throw Error('"start" is not a date and time I can read.');
    const events = j.events.map((e, i) => {
      const n = i + 1, o = { ...e, type: e.type || 'message' };
      if (!TYPES.includes(o.type)) throw Error(`Event ${n} has an unknown type: ${o.type}.`);
      for (const k of ['from', 'who', 'by']) if (o[k] != null) o[k] = add(o[k]);
      if (/message|typing|reaction/.test(o.type) && !o.from) throw Error(`Event ${n} (${o.type}) needs "from".`);
      if (/join|leave|remove/.test(o.type) && !o.who) throw Error(`Event ${n} (${o.type}) needs "who".`);
      if (/message|system/.test(o.type)) { if (o.text == null) throw Error(`Event ${n} (${o.type}) needs "text".`); o.text = String(o.text); }
      if (o.type === 'rename') o.title = String(o.title ?? '');
      if (o.type === 'reaction') o.emoji = String(o.emoji ?? '👍');
      o.typing = o.type === 'message' ? num(e.typing, guess(o.text)) : 0;
      if (e.at != null) {
        const at = new Date(e.at);
        if (isNaN(at)) throw Error(`Event ${n} has an unreadable "at" time.`);
        o.wait = Math.max(0, (at - clock) / 1000); clock = at;
        // Exports often have minute precision only, so messages in one minute get a believable gap.
        if (j.estimate) o.wait = Math.max(o.wait, o.typing + .8); else if (e.typing == null) o.typing = Math.min(o.typing, o.wait);
      } else { o.wait = num(e.wait, o.typing + 1); clock = new Date(+clock + o.wait * 1000); }
      o.clock = clock;
      return o;
    });
    const joins = new Set(events.filter(e => e.type === 'join').map(e => e.who));
    const members = (Array.isArray(j.members) ? j.members.map(m => add(m)) : Object.keys(people).filter(p => !joins.has(p))).filter(Boolean);
    const me = j.me != null && people[j.me] ? String(j.me) : members[0] || Object.keys(people)[0] || '';
    return { title: String(j.title || 'Group chat'), note: j.note ? String(j.note) : '', me, people, members, events };
  }

  function timeline(c, cap) {
    let t = 0;
    const items = c.events.map(e => {
      t += Math.min(e.wait, cap);
      const ty = Math.min(e.typing, cap);
      return e.type === 'typing'
        ? { ...e, land: t, show: t, hide: t + num(e.seconds, 2) }
        : { ...e, land: t, show: ty ? Math.max(0, t - ty) : Infinity, hide: ty ? t : -1 };
    });
    return { items, total: t + 2 };
  }
  return { parse, timeline };
})();
if (typeof module !== 'undefined') module.exports = ChatFile;
