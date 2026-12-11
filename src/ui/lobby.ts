// Phòng chờ của một trận chơi mạng: chia sẻ mã trận, chọn đội + vị trí, chọn tướng, chủ phòng bắt đầu trận.

import { CHAMPIONS, CHAMPION_BY_ID, ChampionDef } from '../sim/champions';
import { SLOT_LANES } from '../sim/world';
import { LANE_NAMES } from '../sim/types';
import { ModelLibrary, faceHtml } from '../render/models';
import { RoomInfo, PlayerInfo, TEAM_SIZE } from '../net/protocol';
import { createBackdrop, brandHtml } from './backdrop';
import { DraftStage, rosterCard, champVars } from './draft';
import { icon } from './icons';
import { esc } from './home';

const TEAM_NAMES = ['Bình Minh', 'Hoàng Hôn'];
const TEAM_SIDES = ['căn cứ bên trái', 'căn cứ bên phải'];

export interface LobbyActions {
  slot(team: 0 | 1, slot: number): void;
  champ(id: string): void;
  kick(id: number): void;
  start(): void;
  leave(): void;
}

async function copyText(text: string): Promise<boolean> {
  try {
    // Chỉ dùng được trên https hoặc localhost
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export class LobbyScreen {
  private root: HTMLElement;
  private q: <T extends HTMLElement = HTMLElement>(id: string) => T;
  private room: RoomInfo;
  private you: number;
  private hovered: ChampionDef | null = null;
  private stage: DraftStage;
  private noteTimer = 0;

  constructor(parent: HTMLElement, lib: ModelLibrary, room: RoomInfo, you: number, private shareUrl: string, private act: LobbyActions) {
    this.room = room;
    this.you = you;
    const root = (this.root = document.createElement('div'));
    root.className = 'screen draft lobby';
    root.innerHTML = `
      <header class="topbar">
        ${brandHtml()}
        <span class="where">Phòng chờ</span>
        <div class="share">
          <div class="sharebox">
            <small>Mã trận</small>
            <b class="code" data-id="code"></b>
            <button class="chip" data-id="copycode">Sao chép mã</button>
          </div>
          <div class="sharebox">
            <span class="link" data-id="link"></span>
            <button class="chip" data-id="copylink">Sao chép đường dẫn</button>
          </div>
        </div>
        <button class="btn quiet" data-id="leave">Rời phòng</button>
      </header>
      <main data-id="teams">
        <section class="teamcol dawn" data-id="team0"></section>
        <section class="teamcol dusk" data-id="team1"></section>
      </main>
      <footer class="dock">
        <div class="roster" data-id="roster"></div>
        <div class="go">
          <small data-id="hint"></small>
          <small class="warn" data-id="note"></small>
          <button class="btn gold big" data-id="start">Bắt đầu trận</button>
        </div>
      </footer>`;
    root.prepend(createBackdrop());
    parent.appendChild(root);
    this.q = <T extends HTMLElement>(id: string) => root.querySelector(`[data-id="${id}"]`) as T;
    this.stage = new DraftStage(lib);
    this.q('team0').after(this.stage.el);

    this.q('code').textContent = room.code;
    this.q('link').textContent = shareUrl;
    const copied = (btn: HTMLElement, label: string) => async (text: string) => {
      const ok = await copyText(text);
      btn.textContent = ok ? 'Đã sao chép ✓' : 'Không sao chép được';
      setTimeout(() => (btn.textContent = label), 1600);
    };
    const codeBtn = this.q('copycode');
    const linkBtn = this.q('copylink');
    codeBtn.addEventListener('click', () => void copied(codeBtn, 'Sao chép mã')(this.room.code));
    linkBtn.addEventListener('click', () => void copied(linkBtn, 'Sao chép đường dẫn')(this.shareUrl));

    // Danh sách tướng
    const roster = this.q('roster');
    for (const d of CHAMPIONS) {
      const card = rosterCard(d);
      const hover = (on: boolean) => () => {
        this.hovered = on ? d : null;
        this.renderDetail();
      };
      card.addEventListener('mouseenter', hover(true));
      card.addEventListener('focus', hover(true));
      card.addEventListener('mouseleave', hover(false));
      card.addEventListener('blur', hover(false));
      card.addEventListener('click', () => {
        if (!card.classList.contains('taken')) this.act.champ(d.id);
      });
      roster.appendChild(card);
    }

    this.q('teams').addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const kick = t.closest<HTMLElement>('[data-kick]');
      if (kick) {
        this.act.kick(Number(kick.dataset.kick));
        return;
      }
      const seat = t.closest<HTMLElement>('.seat.free');
      if (seat) this.act.slot(Number(seat.dataset.team) as 0 | 1, Number(seat.dataset.slot));
    });
    this.q('teams').addEventListener('keydown', (e) => {
      const seat = (e.target as HTMLElement).closest<HTMLElement>('.seat.free');
      if (!seat || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      this.act.slot(Number(seat.dataset.team) as 0 | 1, Number(seat.dataset.slot));
    });
    this.q('start').addEventListener('click', () => this.act.start());
    this.q('leave').addEventListener('click', () => this.act.leave());
    this.update(room, you);
  }

  private get me(): PlayerInfo | undefined {
    return this.room.players.find((p) => p.id === this.you);
  }

  /** Vẽ lại theo trạng thái phòng mới nhất từ máy chủ. */
  update(room: RoomInfo, you: number) {
    const before = this.me?.champ ?? null;
    this.room = room;
    this.you = you;
    this.stage.setPlayer(room.players.find((p) => p.id === you)?.name ?? '');
    const me = this.me;
    const host = room.hostId === you;
    const playing = room.state === 'playing';

    // Hai đội
    const seat = (team: 0 | 1, slot: number) => {
      const p = room.players.find((x) => x.team === team && x.slot === slot);
      const lane = LANE_NAMES[SLOT_LANES[slot]];
      if (!p) {
        return `<div class="seat free" data-team="${team}" data-slot="${slot}" role="button" tabindex="0" title="Chuyển sang vị trí này">
          <span class="face bot">${icon('vintage-robot')}</span>
          <span class="who"><b>Máy điều khiển</b><small>${lane}, bấm để vào chỗ này</small></span>
        </div>`;
      }
      const d = p.champ ? CHAMPION_BY_ID[p.champ] : null;
      const tags = [p.id === you ? '<i class="tag you">Bạn</i>' : '', p.id === room.hostId ? '<i class="tag">Chủ phòng</i>' : ''].join('');
      const face = d ? `<span class="face" style="${champVars(d)}">${faceHtml(d)}</span>` : `<span class="face none">?</span>`;
      const kick = host && p.id !== you && !playing ? `<button class="kick" data-kick="${p.id}" title="Mời ${esc(p.name)} ra khỏi phòng">✕</button>` : '';
      return `<div class="seat${p.id === you ? ' me' : ''}">
        ${face}
        <span class="who"><b>${esc(p.name)}${tags}</b><small>${d ? d.name : 'Chưa chọn tướng'}, ${lane.toLowerCase()}</small></span>
        ${kick}
      </div>`;
    };
    for (const team of [0, 1] as const) {
      this.q('team' + team).innerHTML = `<h3><span>${TEAM_NAMES[team]}</span><small>${TEAM_SIDES[team]}</small></h3>
        ${Array.from({ length: TEAM_SIZE }, (_, slot) => seat(team, slot)).join('')}`;
    }

    // Tướng đã có người chọn
    for (const card of Array.from(this.q('roster').children) as HTMLElement[]) {
      const id = card.dataset.champ!;
      const owner = room.players.find((p) => p.champ === id);
      const mine = !!owner && owner.id === you;
      card.classList.toggle('on', mine);
      card.classList.toggle('taken', !!owner && !mine);
      (card as HTMLButtonElement).disabled = playing;
      card.querySelector('[data-role]')!.textContent = owner ? (mine ? 'Bạn đã chọn' : owner.name) : CHAMPION_BY_ID[id].role;
    }
    this.renderDetail();
    // Vừa chốt một tướng: cho tướng đó làm một động tác
    if (me?.champ && me.champ !== before) this.stage.flourish();

    // Nút bắt đầu và lời nhắc
    const start = this.q<HTMLButtonElement>('start');
    const waiting = room.players.filter((p) => !p.champ);
    const hostName = room.players.find((p) => p.id === room.hostId)?.name ?? '';
    let hint: string;
    if (playing) hint = 'Trận trước đang kết thúc ở các máy khác, chờ một chút…';
    else if (me && !me.champ) hint = 'Hãy chọn một tướng ở dải bên dưới.';
    else if (waiting.length > 0) hint = `Còn chờ ${waiting.map((p) => p.name).join(', ')} chọn tướng.`;
    else if (host) hint = `Mọi người đã sẵn sàng. ${TEAM_SIZE * 2 - room.players.length} vị trí còn trống sẽ do máy điều khiển.`;
    else hint = `Chờ chủ phòng ${hostName} bắt đầu trận…`;
    start.classList.toggle('hidden', !host);
    start.disabled = playing || waiting.length > 0;
    this.q('hint').textContent = hint;
  }

  private renderDetail() {
    const mine = this.me?.champ ? CHAMPION_BY_ID[this.me.champ] : null;
    this.stage.show(this.hovered ?? mine ?? CHAMPIONS[0]);
  }

  /** Hiện một thông báo ngắn (lỗi từ máy chủ, trận vừa kết thúc…). */
  note(msg: string) {
    const n = this.q('note');
    n.textContent = msg;
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => (n.textContent = ''), 6000);
  }

  dispose() {
    clearTimeout(this.noteTimer);
    this.stage.dispose();
    this.root.remove();
  }
}
