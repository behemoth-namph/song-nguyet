// AI cho tướng máy: đi đường, ăn lính, đẩy trụ, giao tranh, rút lui, biến về mua đồ.

import { Vec, dist, norm, BLUE, NEUTRAL } from './types';
import { World, TOWER_RANGE, TICK } from './world';
import { Unit } from './unit';
import { LANES, SPAWN_POS, CORE_POS, FOUNTAIN_RADIUS, laneProgress, lanePoint } from './map';
import { BUILDS, MAX_ITEMS, WARD, buyCheck, nextPurchase } from './items';
import { AbilityDef } from './champions';

/** Máy gom được chừng này vàng (hoặc đủ cho món đang nhắm) thì về căn cứ mua đồ. */
const TRIP_GOLD = 1200;

class Bot {
  private t: number;
  private retreat = false;
  private shopTrip = false;
  private buildIdx = 0;
  private lastDest: Vec = { x: -99, y: -99 };
  private side: number;

  constructor(readonly u: Unit, idx: number) {
    this.t = 0.05 * idx;
    this.side = (idx % 3) - 1;
  }

  update(w: World, dt: number) {
    this.t -= dt;
    if (this.t > 0) return;
    this.t = 0.2;
    this.think(w);
  }

  private moveTo(w: World, dest: Vec) {
    const u = this.u;
    if ((u.order.type === 'move' || u.order.type === 'attackMove') && dist(this.lastDest, dest) < 1.5 && u.path.length > 0) return;
    if (dist(u.pos, dest) < 0.8) {
      if (u.order.type !== 'idle') w.orderStop(u);
      u.acquireT = 0;
      return;
    }
    this.lastDest = { x: dest.x, y: dest.y };
    w.orderMove(u, dest);
  }

  private shop(w: World) {
    const u = this.u;
    const c = u.champ!;
    if (!w.nearShop(u)) return;
    if (!c.trinket) w.buyItem(u, WARD.id);
    // Mua được tới đâu hay tới đó: đủ tiền thì lấy cả món đang nhắm, không thì mua dần từng mảnh của nó
    for (let guard = 0; guard < 24; guard++) {
      const target = this.buildTarget();
      if (!target) break;
      const step = nextPurchase(c.items, c.gold, target);
      if (!step || w.buyItem(u, step)) break;
      if (step === target) this.buildIdx++;
    }
  }

  /** Món đang nhắm tới trong lối lên đồ (bỏ qua món không mang thêm được, ví dụ đôi giày thứ hai). */
  private buildTarget(): string | null {
    const c = this.u.champ!;
    const build = BUILDS[c.def.build];
    while (this.buildIdx < build.length && buyCheck(c.items, 0, build[this.buildIdx]).why === 'unique') this.buildIdx++;
    return this.buildIdx < build.length ? build[this.buildIdx] : null;
  }

  /** Số vàng đáng để về căn cứ một chuyến: đủ cho món đang nhắm, hoặc đủ mua một hai mảnh của nó. */
  private nextItemCost(): number | null {
    const c = this.u.champ!;
    const target = this.buildTarget();
    if (!target) return null;
    const { plan, why } = buyCheck(c.items, 1e9, target);
    if (why === 'full') return null;
    // Túi đã chật thì không còn chỗ chứa mảnh lẻ: phải gom đủ tiền cho cả món
    return c.items.length >= MAX_ITEMS ? plan.price : Math.min(plan.price, TRIP_GOLD);
  }

  /** Điểm ngắm có đón đầu chuyển động của mục tiêu. */
  private aim(target: Unit, speed = 20): Vec {
    const u = this.u;
    const d = dist(u.pos, target.pos);
    const lead = Math.min(0.6, d / speed) * 0.8;
    return {
      x: target.pos.x + ((target.pos.x - target.prevPos.x) / TICK) * lead,
      y: target.pos.y + ((target.pos.y - target.prevPos.y) / TICK) * lead,
    };
  }

  private tryCast(w: World, slot: number, a: AbilityDef, target: Unit): boolean {
    const u = this.u;
    if (a.target === 'unit') {
      if (a.champOnly && target.kind !== 'champion') return false;
      if (target.isStructure) return false;
      return w.cast(u, slot, target.pos, target) === null;
    }
    if (a.target === 'self') return w.cast(u, slot, u.pos) === null;
    return w.cast(u, slot, this.aim(target)) === null;
  }

  private offense(w: World, target: Unit, allIn: boolean, enemyCount: number): boolean {
    const u = this.u;
    const c = u.champ!;
    const d = dist(u.pos, target.pos);
    const hp = u.hpPct();
    for (const slot of [3, 0, 1, 2]) {
      if (w.castBlock(u, slot)) continue;
      const a = c.def.abilities[slot];
      const ult = slot === 3;
      const chance = target.hpPct() < 0.7 || enemyCount >= 2;
      let go = false;
      switch (a.ai) {
        case 'nuke':
          go = a.target === 'unit' ? d <= a.range + target.radius : d <= a.range * 0.9 + (a.target === 'point' ? (a.radius ?? 0) * 0.5 : 0);
          break;
        case 'ult':
          go = chance && (a.target === 'unit' ? allIn && d <= a.range + target.radius : d <= a.range * 0.9);
          break;
        case 'self_aoe':
          go = d <= (a.radius ?? 3) * 0.8 && (!ult || chance);
          break;
        case 'steroid':
          go = allIn && d <= u.stats.range + 3 && (!ult || target.hpPct() < 0.85 || hp < 0.6);
          break;
        case 'shield':
          go = d <= 7 && hp < 0.85;
          break;
        case 'gapclose':
          go = allIn && d > u.stats.range + 1.2 && d <= a.range + (a.radius ?? 0) * 0.5;
          break;
        default:
          break;
      }
      if (go && this.tryCast(w, slot, a, target)) return true;
    }
    return false;
  }

  private support(w: World, allies: Unit[], enemies: Unit[]): boolean {
    const u = this.u;
    const c = u.champ!;
    for (let slot = 0; slot < 4; slot++) {
      const a = c.def.abilities[slot];
      if (a.ai !== 'heal' && a.ai !== 'ally_shield' && !a.heals) continue;
      if (w.castBlock(u, slot)) continue;
      // Chiêu toả quanh mình (hồi máu cả đội) tính theo bán kính, và chỉ dùng khi có nhiều người cần hoặc một người sắp gục
      const around = a.target === 'self';
      const pool = [u, ...allies].filter((x) => dist(x.pos, u.pos) <= (around ? (a.radius ?? 5) * 0.9 : a.range));
      pool.sort((x, y) => x.hpPct() - y.hpPct());
      const t = pool[0];
      if (!t) continue;
      const threatened = enemies.some((e) => dist(e.pos, t.pos) < 9);
      const need = around
        ? threatened && (t.hpPct() < 0.35 || pool.filter((x) => x.hpPct() < 0.6).length >= 2)
        : a.ai === 'heal'
          ? t.hpPct() < 0.6 || (t.hpPct() < 0.8 && u.mp > u.stats.maxMp * 0.5)
          : t.hpPct() < 0.8 && threatened;
      // (chiêu toả quanh mình vừa hồi máu vừa gây sát thương thì phần tấn công do offense() lo)
      if (!need) continue;
      if (w.cast(u, slot, t.pos, a.target === 'ally' ? t : null) === null) return true;
    }
    return false;
  }

  /** Cắm mắt vào bụi cỏ gần chỗ đang đứng mà đội mình chưa có mắt canh. */
  private ward(w: World) {
    const u = this.u;
    const c = u.champ!;
    // Đang biến về thì thôi: cắm mắt sẽ làm gián đoạn
    if (!c.trinket || c.wardCd > 0 || c.recall > 0) return;
    let best: Vec | null = null;
    let bestD: number = WARD.range;
    for (const spot of w.nav.brushSpots) {
      const d = dist(spot, u.pos);
      if (d >= bestD) continue;
      if (w.wards.some((wd) => wd.team === u.team && dist(wd.pos, spot) < 7)) continue;
      bestD = d;
      best = spot;
    }
    if (best) w.placeWard(u, best);
  }

  private laneFront(w: World): Vec {
    const u = this.u;
    const c = u.champ!;
    const pts = LANES[u.team][c.lane];
    let front = -1;
    for (const m of w.units) {
      if (m.kind !== 'minion' || !m.alive || m.team !== u.team || m.lane !== c.lane) continue;
      const s = laneProgress(pts, m.pos);
      if (s > front) front = s;
    }
    if (front < 0) {
      // Không có lính: đứng sau trụ đồng minh ngoài cùng còn sống
      let best = 12;
      for (const t of w.towers) {
        if (!t.alive || t.team !== u.team || t.lane !== c.lane) continue;
        best = Math.max(best, laneProgress(pts, t.pos) - 2);
      }
      front = best;
    } else {
      front -= u.ranged ? 5.5 : 2.5;
    }
    const p = lanePoint(pts, Math.max(6, front));
    const ahead = lanePoint(pts, Math.max(6, front) + 1);
    const d = norm(ahead.x - p.x, ahead.y - p.y);
    return w.nav.nearestFree({ x: p.x - d.y * this.side * 1.8, y: p.y + d.x * this.side * 1.8 });
  }

  private think(w: World) {
    const u = this.u;
    const c = u.champ!;
    this.shop(w);
    if (!u.alive) {
      this.retreat = false;
      this.shopTrip = false;
      return;
    }
    if (u.dash || u.stunned) return;

    const hp = u.hpPct();
    const spawn = SPAWN_POS[u.team];
    const atBase = dist(u.pos, spawn) < FOUNTAIN_RADIUS - 1;
    // Máy cũng chỉ biết những gì đội mình đang nhìn thấy
    const enemies = w.champions.filter((e) => e.alive && e.team !== u.team && dist(e.pos, u.pos) < 14 && w.sees(u.team, e));
    const allies = w.champions.filter((a) => a.alive && a.team === u.team && a !== u && dist(a.pos, u.pos) < 12);
    enemies.sort((a, b) => dist(a.pos, u.pos) - dist(b.pos, u.pos));
    const closest = enemies[0];
    const closeD = closest ? dist(closest.pos, u.pos) : Infinity;

    if (this.support(w, allies, enemies)) return;

    // ---- phép bổ trợ khi nguy cấp
    if (hp < 0.22 && closeD < 9 && c.summonerCds[1] <= 0) w.castSummoner(u, 1, u.pos);

    // ---- quyết định rút lui / về mua đồ
    // Tướng hỗ trợ mỏng máu và ít sát thương: lùi sớm hơn và không tự mình lao vào giao tranh
    const timid = c.def.build === 'support';
    if (hp < (timid ? 0.36 : 0.27)) this.retreat = true;
    if (this.retreat && hp > 0.8) this.retreat = false;
    const cost = this.nextItemCost();
    if (!this.shopTrip && cost !== null && c.gold >= cost + 250 && enemies.length === 0 && !atBase) this.shopTrip = true;
    if (this.shopTrip && (cost === null || c.gold < cost)) this.shopTrip = false;

    if (this.retreat || this.shopTrip) {
      if (atBase) {
        if (u.order.type !== 'idle') w.orderStop(u);
        return;
      }
      const minionThreat = w.units.some((m) => m.alive && m.kind !== 'champion' && m.team !== u.team && m.target === u && dist(m.pos, u.pos) < 11 && w.sees(u.team, m));
      const threat = closeD < 11 || minionThreat;
      if (!threat && dist(u.pos, spawn) > 30) {
        if (c.recall <= 0) w.startRecall(u);
        return;
      }
      if (c.recall > 0 && !threat) return;
      if (this.retreat && closeD < 8) {
        const away = norm(spawn.x - u.pos.x, spawn.y - u.pos.y);
        for (let slot = 0; slot < 3; slot++) {
          const a = c.def.abilities[slot];
          if (!a.mobility || a.target === 'unit' || w.castBlock(u, slot)) continue;
          const pt = { x: u.pos.x + away.x * a.range, y: u.pos.y + away.y * a.range };
          if (!w.nav.blocked(pt.x, pt.y) && w.cast(u, slot, pt) === null) return;
        }
        if (hp < 0.18 && closeD < 4.5 && c.summonerCds[0] <= 0) {
          w.castSummoner(u, 0, { x: u.pos.x + away.x * 6, y: u.pos.y + away.y * 6 });
        }
        // Chiêu tự vệ / khống chế để cắt đuôi
        for (let slot = 0; slot < 3; slot++) {
          const a = c.def.abilities[slot];
          if (w.castBlock(u, slot)) continue;
          if (a.ai === 'shield' && w.cast(u, slot, u.pos) === null) break;
          if (a.ai === 'nuke' && a.target !== 'unit' && closeD <= a.range * 0.8 && w.cast(u, slot, this.aim(closest)) === null) break;
        }
      }
      this.moveTo(w, spawn);
      return;
    }

    // ---- an toàn trước trụ địch
    const pts = LANES[u.team][c.lane];
    let danger: Unit | null = null;
    let cover = 0;
    for (const t of w.towers) {
      if (!t.alive || t.team === u.team) continue;
      if (dist(t.pos, u.pos) > TOWER_RANGE + 2.5) continue;
      danger = t;
      cover = w.units.filter((m) => m.alive && m.kind === 'minion' && m.team === u.team && dist(m.pos, t.pos) <= TOWER_RANGE).length;
      break;
    }
    const enemySpawn = SPAWN_POS[u.team === BLUE ? 1 : 0];
    if (dist(u.pos, enemySpawn) < FOUNTAIN_RADIUS + 7) {
      this.moveTo(w, lanePoint(pts, laneProgress(pts, u.pos) - 12));
      return;
    }
    if (danger && (danger.target === u || cover < 2)) {
      this.moveTo(w, lanePoint(pts, Math.max(4, laneProgress(pts, danger.pos) - TOWER_RANGE - 4.5)));
      return;
    }

    // ---- giao tranh
    const underTower = (e: Unit) =>
      w.towers.some((t) => t.alive && t.team === e.team && dist(t.pos, e.pos) < TOWER_RANGE + 1 &&
        w.units.filter((m) => m.alive && m.kind === 'minion' && m.team === u.team && dist(m.pos, t.pos) <= TOWER_RANGE).length < 2);
    const nearEnemies = enemies.filter((e) => dist(e.pos, u.pos) < 10);
    const targets = enemies.filter((e) => dist(e.pos, u.pos) < 11.5);
    targets.sort((a, b) => a.hp - b.hp);
    const target = targets[0];
    if (target) {
      const safe = !underTower(target);
      const numbers = allies.length + 1 >= nearEnemies.length;
      const fight = safe && hp > 0.4 && (!timid || allies.length > 0 || target.hpPct() < 0.3) &&
        ((numbers && hp + 0.2 >= target.hpPct()) || target.hpPct() < 0.3 || allies.length > nearEnemies.length);
      if (fight) {
        if (this.offense(w, target, true, nearEnemies.length)) return;
        w.orderAttack(u, target);
        return;
      }
      // Cấu máu từ xa nếu còn dư năng lượng
      if (u.mp / u.stats.maxMp > 0.4 && this.offense(w, target, false, nearEnemies.length)) return;
      // Bị áp đảo: lùi lại một chút
      if (!numbers && closeD < 8) {
        this.moveTo(w, lanePoint(pts, laneProgress(pts, u.pos) - 9));
        return;
      }
    }

    this.ward(w);

    // ---- về thủ nhà khi căn cứ bị áp sát (chỉ hai tướng máy gần nhà nhất)
    const core = CORE_POS[u.team];
    let threat: Unit | null = null;
    let threatD = Infinity;
    let threatN = 0;
    for (const e of w.units) {
      if (!e.alive || e.team === u.team || e.team === NEUTRAL || e.isStructure) continue;
      const d = dist(e.pos, core);
      if (d > 20 || !w.sees(u.team, e)) continue;
      threatN += e.kind === 'champion' ? 3 : 1;
      if (d < threatD) {
        threatD = d;
        threat = e;
      }
    }
    if (threat && threatN >= 3 && dist(u.pos, threat.pos) > 9) {
      const myD = dist(u.pos, core);
      const closer = w.champions.filter((a) => a.alive && a.team === u.team && a !== u && a.champ!.isBot && dist(a.pos, core) < myD).length;
      if (closer < 2) {
        if (myD > 48 && enemies.length === 0) {
          if (c.recall <= 0) w.startRecall(u);
        } else this.moveTo(w, threat.pos);
        return;
      }
    }

    // ---- ăn lính
    let pick: Unit | null = null;
    let pickScore = Infinity;
    let minionCount = 0;
    for (const m of w.units) {
      if (!m.alive || m.kind !== 'minion' || m.team === u.team) continue;
      const d = dist(m.pos, u.pos);
      if (d > 10 || !w.sees(u.team, m)) continue;
      minionCount++;
      const killable = m.hp <= u.stats.ad * (100 / (100 + m.stats.armor)) * 1.1;
      const s = (killable ? -1000 : 0) + m.hp + d * 8;
      if (s < pickScore) {
        pickScore = s;
        pick = m;
      }
    }
    if (pick) {
      if (minionCount >= 3 && u.mp / u.stats.maxMp > 0.6 && enemies.length === 0) {
        for (let slot = 0; slot < 3; slot++) {
          const a = c.def.abilities[slot];
          if (a.ai !== 'nuke' && a.ai !== 'self_aoe') continue;
          if (a.target === 'unit' || w.castBlock(u, slot)) continue;
          const d = dist(pick.pos, u.pos);
          if (a.ai === 'self_aoe' ? d <= (a.radius ?? 3) * 0.7 : d <= a.range * 0.9) {
            if (this.tryCast(w, slot, a, pick)) return;
          }
        }
      }
      w.orderAttack(u, pick);
      return;
    }

    // ---- đẩy trụ / lõi
    let structure: Unit | null = null;
    let sd = 14;
    for (const s of [...w.towers, ...w.cores]) {
      if (!s.alive || s.team === u.team || s.invulnerable) continue;
      const d = dist(s.pos, u.pos);
      if (d < sd) {
        sd = d;
        structure = s;
      }
    }
    if (structure && (structure.kind === 'core' || cover >= 2)) {
      for (let slot = 0; slot < 4; slot++) {
        const a = c.def.abilities[slot];
        if (a.ai === 'steroid' && slot !== 3 && sd <= u.stats.range + 3 && !w.castBlock(u, slot)) w.cast(u, slot, u.pos);
      }
      w.orderAttack(u, structure);
      return;
    }

    // ---- về vị trí trên đường
    this.moveTo(w, this.laneFront(w));
  }
}

export function attachBots(w: World) {
  const bots = w.champions.filter((c) => c.champ!.isBot).map((u, i) => new Bot(u, i));
  w.onThink = (dt) => {
    for (const b of bots) b.update(w, dt);
  };
  // Người chơi rời trận thì máy điều khiển thay; vào lại thì trả quyền điều khiển
  w.onBotChange = (u, bot) => {
    const i = bots.findIndex((b) => b.u === u);
    if (bot && i < 0) bots.push(new Bot(u, w.champions.indexOf(u)));
    else if (!bot && i >= 0) bots.splice(i, 1);
  };
}
