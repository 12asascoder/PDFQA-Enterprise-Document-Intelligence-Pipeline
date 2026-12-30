// Three WebGL scenes: the library of sheets, the name orbit, and the layered search path.
import * as THREE from "three";

const still = matchMedia("(prefers-reduced-motion: reduce)");
export const PLIES = ["#ffffff", "#ffe169", "#ffb3c4", "#a9e5cf", "#b9c6ff"];
export const ply = (docId) => PLIES[docId % PLIES.length];
const ease = (t) => 1 - (1 - t) ** 3;
// Deterministic noise keeps every sheet's tilt the same between visits.
const noise = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };

/** Renderer, sizing and a loop that sleeps while the canvas is off screen. */
function stage(canvas, { fov = 38, frame, resize }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(fov, 1, 0.1, 100);
  scene.add(new THREE.HemisphereLight("#ffffff", "#6a78e8", 2.1));
  const sun = new THREE.DirectionalLight("#ffffff", 1.9);
  sun.position.set(4, 8, 7);
  scene.add(sun);
  let last = 0;
  const draw = (now) => {
    const dt = Math.min((now - last) / 1000 || 0, 0.05);
    last = now;
    frame(dt, now / 1000);
    renderer.render(scene, camera);
  };
  new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = canvas;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    resize?.(w, h);
    camera.updateProjectionMatrix();
    draw(performance.now());
  }).observe(canvas);
  new IntersectionObserver(([e]) => renderer.setAnimationLoop(e.isIntersecting ? draw : null)).observe(canvas);
  return { scene, camera, renderer };
}

/** Drag to turn a group; it keeps a slow drift when nobody is touching it. */
function turnable(canvas, group, { drift = 0.05, tilt = 0.5 } = {}) {
  const s = { yaw: group.rotation.y, pitch: group.rotation.x, dragged: 0, held: false };
  let x, y;
  canvas.addEventListener("pointerdown", (e) => { s.held = true; s.dragged = 0; [x, y] = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!s.held) return;
    const dx = e.clientX - x, dy = e.clientY - y;
    s.yaw += dx * 0.006;
    s.pitch = Math.max(-tilt, Math.min(tilt, s.pitch + dy * 0.004));
    s.dragged += Math.abs(dx) + Math.abs(dy);
    [x, y] = [e.clientX, e.clientY];
  });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => (s.held = false));
  s.step = (dt, moving = true) => {
    if (!s.held && moving && !still.matches) s.yaw += drift * dt;
    const k = 1 - Math.exp(-9 * dt);
    group.rotation.y += (s.yaw - group.rotation.y) * k;
    group.rotation.x += (s.pitch - group.rotation.x) * k;
  };
  return s;
}

function pageTexture() {
  const c = document.createElement("canvas");
  c.width = 192; c.height = 256;
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, 192, 256);
  g.fillStyle = "#26318f"; g.fillRect(20, 24, 96, 12);
  g.fillStyle = "#8d97d6";
  for (let i = 0; i < 13; i++) if (i !== 6) g.fillRect(20, 54 + i * 14, i % 6 === 5 ? 80 : 130 + noise(i) * 22, 5);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** A sheet large enough to read: the document's name, page and the passage itself. */
function passageTexture(hit) {
  const c = document.createElement("canvas"), W = 480, H = 640, pad = 34;
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  g.fillStyle = ply(hit.doc_id); g.fillRect(0, 0, W, H);
  g.fillStyle = "#141b52";
  const write = (text, font, y, step, max) => {
    g.font = font;
    let line = "", n = 0;
    for (const word of text.split(/\s+/)) {
      if (line && g.measureText(`${line} ${word}`).width > W - pad * 2) {
        g.fillText(line, pad, y); y += step; line = word;
        if (++n >= max) return y;
      } else line = line ? `${line} ${word}` : word;
    }
    g.fillText(line, pad, y);
    return y + step;
  };
  const y = write(hit.name.replace(/\.(pdf|txt)$/i, "").replaceAll("_", " "), "700 30px Archivo, sans-serif", 58, 35, 3);
  if (hit.page) { g.font = "500 22px Archivo, sans-serif"; g.fillText(`Page ${hit.page}`, pad, y); }
  write(hit.text, "400 22px Archivo, sans-serif", y + 48, 30, Math.floor((H - y - 70) / 30));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The library. Each sheet is a real passage; distance between sheets reflects meaning. */
export function libraryScene(canvas, { onOpen, onHover }) {
  const world = new THREE.Group(), MAX = 2600, EXTRA = 2400;
  world.rotation.set(0.32, -0.45, 0);
  const paper = new THREE.MeshStandardMaterial({ color: "#fff", roughness: 0.85 });
  const face = new THREE.MeshStandardMaterial({ map: pageTexture(), roughness: 0.85 });
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.4, 0.008), [paper, paper, paper, paper, face, face], MAX);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  world.add(mesh);

  const cards = new THREE.Group(), cardShape = new THREE.PlaneGeometry(0.3, 0.4);
  world.add(cards);

  let sheets = [], born = 0, raised = [], lit = null, busy = true, width = 1000;
  const m = new THREE.Matrix4(), color = new THREE.Color(), inv = new THREE.Quaternion(), v = new THREE.Vector3();
  const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));

  const { scene, camera } = stage(canvas, {
    resize(w, h) {
      width = w;
      const side = w > 860;
      camera.position.set(0, 0, side ? 11.5 : 13);
      // Shift the picture right so the search panel never covers it.
      side ? camera.setViewOffset(w, h, -w * 0.245, 0, w, h) : camera.clearViewOffset();
      busy = true;
    },
    frame(dt, t) {
      turn.step(dt, !raised.length);
      if (!born && sheets.length) born = t;
      const age = still.matches ? 99 : t - born;
      if (!busy && !raised.length && age > 4) return;
      inv.copy(world.quaternion).invert();
      let moving = false;
      sheets.forEach((s, i) => {
        const slot = raised.indexOf(s.id);
        let to = s.home, quat = s.tilt, size = raised.length ? 0.72 : 1;
        if (slot >= 0) {
          // Matches face the reader in a loose fan, best one nearest.
          const col = slot % 4, row = Math.floor(slot / 4);
          v.set((col - 1.5) * 0.93, 0.66 - row * 1.32, 4.3 - slot * 0.05 + (s.id === lit ? 0.5 : 0)).applyQuaternion(inv);
          to = v; quat = inv; size = 2.9;
        }
        const go = Math.min(1, Math.max(0, (age - s.delay) / 1.5));
        if (go < 1) {
          s.pos.lerpVectors(s.stack, to, ease(go));
          s.rot.slerpQuaternions(flat, quat, ease(go));
          s.size = size;
          moving = true;
        } else {
          const k = still.matches ? 1 : 1 - Math.exp(-6 * dt);
          if (s.pos.distanceToSquared(to) > 1e-5 || Math.abs(s.size - size) > 0.004) moving = true;
          s.pos.lerp(to, k); s.rot.slerp(quat, k); s.size += (size - s.size) * k;
        }
        mesh.setMatrixAt(i, m.compose(s.pos, s.rot, v.setScalar(s.size)));
        const card = cards.children[slot];
        if (card) {
          card.quaternion.copy(s.rot);
          card.position.set(0, 0, 0.006 * s.size).applyQuaternion(s.rot).add(s.pos);
          card.scale.setScalar(s.size);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null; // raycasting needs the moved sheets
      busy = moving;
    },
  });
  scene.add(world);
  const turn = turnable(canvas, world);

  const sheet = (id, doc, p, i, n) => {
    const home = new THREE.Vector3(p[0] * 2.5, p[1] * 2.5, p[2] * 2.4);
    const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler((noise(id) - 0.5) * 1.1, (noise(id + 9) - 0.5) * 1.7, (noise(id + 5) - 0.5) * 0.6));
    const stack = new THREE.Vector3((noise(id + 2) - 0.5) * 0.06, (i / n - 0.5) * 3.2, (noise(id + 3) - 0.5) * 0.06);
    return { id, doc, home, tilt, stack, pos: stack.clone(), rot: flat.clone(), size: 1, delay: 0.5 + (1 - i / n) * 1.3 };
  };
  const paint = () => {
    mesh.count = sheets.length;
    sheets.forEach((s, i) => mesh.setColorAt(i, color.set(ply(s.doc))));
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    busy = true;
  };

  const ray = new THREE.Raycaster(), at = new THREE.Vector2();
  const pick = (e) => {
    const r = canvas.getBoundingClientRect();
    at.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(at, camera);
    const s = sheets[ray.intersectObject(mesh)[0]?.instanceId];
    return s?.id > 0 ? s : null;
  };
  let queued = false;
  canvas.addEventListener("pointermove", (e) => {
    if (turn.held || queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      const s = pick(e), r = canvas.getBoundingClientRect();
      canvas.classList.toggle("over", !!s);
      onHover(s, e.clientX - r.left, e.clientY - r.top);
    });
  });
  canvas.addEventListener("pointerleave", () => onHover(null));
  canvas.addEventListener("click", (e) => { const s = turn.dragged < 6 && pick(e); if (s) onOpen(s.id); });

  return {
    setPoints(points) {
      const old = new Map(sheets.map((s) => [s.id, s]));
      // An empty library still shows paper: a loose spiral of blank sheets (negative ids).
      const list = points.length ? points.slice(0, EXTRA) : Array.from({ length: 260 }, (_, i) => {
        const a = i * 0.19, r = 0.55 + noise(i) * 0.12;
        return [-1 - i, i, Math.cos(a) * r, i / 130 - 1, Math.sin(a) * r];
      });
      sheets = list.map(([id, doc, ...p], i) => {
        const s = sheet(id, doc, p, i, list.length), before = old.get(id);
        if (before) Object.assign(s, { pos: before.pos, rot: before.rot, size: before.size, delay: -9 });
        else if (old.size && [...old.keys()][0] > 0) { s.pos.copy(s.home).multiplyScalar(2.2); s.delay = -9; }
        return s;
      });
      if (!old.size || [...old.keys()][0] < 0) born = 0;
      paint();
    },
    raise(hits) {
      raised = hits.map((h) => h.id);
      if (raised.length) born = -99; // a search does not wait for the opening animation
      cards.children.forEach((c) => { c.material.map.dispose(); c.material.dispose(); });
      cards.clear();
      for (const h of hits) cards.add(new THREE.Mesh(cardShape, new THREE.MeshBasicMaterial({ map: passageTexture(h) })));
      const known = new Set(sheets.map((s) => s.id));
      for (const h of hits) if (!known.has(h.id) && h.position && sheets.length < MAX) {
        const s = sheet(h.id, h.doc_id, h.position, 0, 1);
        s.pos.copy(s.home); s.delay = -9;
        sheets.push(s);
      }
      paint();
    },
    light(id) { lit = id; busy = true; },
  };
}

/** One name in the middle, the names that share its passages around it. */
export function orbitScene(canvas, labels, onPick) {
  const world = new THREE.Group();
  let nodes = [];
  const v = new THREE.Vector3();
  const { scene, camera } = stage(canvas, {
    resize(w, h) { camera.position.z = w < 600 ? 9.5 : 7.4; },
    frame(dt) {
      turn.step(dt);
      world.updateMatrixWorld();
      const w = canvas.clientWidth, h = canvas.clientHeight;
      for (const n of nodes) {
        n.grow = still.matches ? 1 : Math.min(1, n.grow + dt * 1.8);
        n.mesh.position.copy(n.home).multiplyScalar(ease(n.grow));
        n.mesh.quaternion.copy(world.quaternion).invert();
        v.copy(n.mesh.position).applyMatrix4(world.matrixWorld);
        const near = (v.z + 3) / 6;
        v.y -= n.half;
        v.project(camera);
        const x = Math.min(w - n.tag.offsetWidth, Math.max(0, (v.x * 0.5 + 0.5) * w - n.tag.offsetWidth / 2));
        n.tag.style.transform = `translate(${x}px, ${(0.5 - v.y * 0.5) * h + 4}px)`;
        n.tag.style.opacity = n.core ? 1 : 0.45 + 0.55 * Math.min(1, Math.max(0, near));
        n.tag.style.zIndex = Math.round(near * 10) + 1;
        if (n.line) { n.line.geometry.attributes.position.setXYZ(1, ...n.mesh.position); n.line.geometry.attributes.position.needsUpdate = true; }
      }
    },
  });
  scene.add(world);
  const turn = turnable(canvas, world, { drift: 0.14 });
  const tones = { ORG: 1, PERSON: 2, GPE: 3, LOC: 3 };
  return (entity) => {
    world.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); });
    world.clear();
    labels.replaceChildren();
    const most = entity.linked[0]?.together || 1;
    nodes = [entity, ...entity.linked].map((e, i, all) => {
      const core = i === 0, k = (i - 0.5) / Math.max(1, all.length - 1), up = 1 - 2 * k, a = i * 2.39996;
      const r = 2.55, ring = Math.sqrt(Math.max(0, 1 - up * up));
      const home = core ? new THREE.Vector3() : new THREE.Vector3(Math.cos(a) * ring * r, up * r * 0.8, Math.sin(a) * ring * r);
      const size = core ? 1 : 0.42 + 0.4 * (e.together / most);
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.6 * size, 0.8 * size, 0.03), new THREE.MeshStandardMaterial({ color: PLIES[tones[e.type] ?? 4], roughness: 0.8 }));
      world.add(mesh);
      let line;
      if (!core) {
        const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
        line = new THREE.Line(g, new THREE.LineBasicMaterial({ color: "#8f9bf0" }));
        line.frustumCulled = false;
        world.add(line);
      }
      const tag = document.createElement("button");
      tag.textContent = e.name;
      tag.className = core ? "core" : "";
      if (!core) tag.title = `${e.together} shared passages`;
      tag.onclick = () => onPick(e.id);
      labels.append(tag);
      return { mesh, home, line, tag, core, grow: 0, half: 0.4 * size };
    });
  };
}

/** Illustration of the search path: sparse layer on top, everything at the bottom. */
export function descentScene(canvas) {
  const world = new THREE.Group();
  world.rotation.set(0.42, 0.5, 0);
  const layers = [[7, 1.75], [34, 0], [190, -1.75]], goal = new THREE.Vector2(0.95, 0.55), all = [];
  const box = new THREE.BoxGeometry(0.15, 0.02, 0.2);
  for (const [count, y] of layers) {
    const pts = Array.from({ length: count }, (_, i) => new THREE.Vector3((noise(i * 3 + count) - 0.5) * 4.6, y, (noise(i * 7 + count + 1) - 0.5) * 3.4));
    all.push(pts);
    const plane = new THREE.Mesh(new THREE.BoxGeometry(5, 0.015, 3.8), new THREE.MeshStandardMaterial({ color: "#5b6cf0", transparent: true, opacity: 0.2, depthWrite: false }));
    plane.position.y = y - 0.04;
    world.add(plane);
    const dots = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ color: "#7484f5" }), count);
    pts.forEach((p, i) => dots.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p)));
    world.add(dots);
  }
  // Greedy walk: on each layer keep stepping to a nearer neighbour, then drop.
  const gap = (p) => Math.hypot(p.x - goal.x, p.z - goal.y), path = [all[0].reduce((a, b) => (gap(a) > gap(b) ? a : b))];
  all.forEach((pts, i) => {
    let here = path.at(-1);
    if (i) { here = pts.reduce((a, b) => (a.distanceTo(here) < b.distanceTo(here) ? a : b)); path.push(here); }
    for (let hop = 0; hop < 3; hop++) {
      const next = pts.filter((p) => gap(p) < gap(here) - 0.01).sort((a, b) => a.distanceTo(here) - b.distanceTo(here))[0];
      if (!next) break;
      const jump = hop === 2 ? pts.reduce((a, b) => (gap(a) < gap(b) ? a : b)) : next;
      path.push((here = jump));
    }
  });
  const hot = new THREE.MeshStandardMaterial({ color: "#ff5f86", emissive: "#ff5f86", emissiveIntensity: 0.35 });
  const legs = path.slice(1).map((b, i) => {
    const a = path[i], leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 8), hot);
    leg.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
    world.add(leg);
    return { a, b, leg, long: a.distanceTo(b) };
  });
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.4), hot);
  world.add(head);
  const total = legs.length * 0.55;
  const { scene, camera } = stage(canvas, {
    resize(w, h) { camera.position.z = w / h < 1.1 ? 13.5 : 11.2; },
    frame(dt, t) {
      turn.step(dt);
      const now = still.matches ? total : t % (total + 2.2);
      legs.forEach(({ a, b, leg, long }, i) => {
        const k = ease(Math.min(1, Math.max(0, (now - i * 0.55) / 0.5)));
        leg.visible = k > 0;
        leg.scale.y = Math.max(0.001, long * k);
        leg.position.lerpVectors(a, b, k / 2);
        if (k > 0 || i === 0) head.position.lerpVectors(a, b, k);
      });
    },
  });
  scene.add(world);
  const turn = turnable(canvas, world, { drift: 0.09 });
}
