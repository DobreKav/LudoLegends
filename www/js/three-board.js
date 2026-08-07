import * as THREE from '../vendor/three.module.min.js';
import { RoundedBoxGeometry } from '../vendor/RoundedBoxGeometry.js';

const COLORS = {
  red: 0xc82232,
  blue: 0x176bc0,
  green: 0x169454,
  yellow: 0xe5a91a,
};

const START_CELLS = { red: 0, blue: 39, green: 26, yellow: 13 };
const SAFE_CELLS = new Set([8, 21, 34, 47]);
const STAR_SURPRISE_CELLS = new Set([8, 21, 34, 47]);

export class ThreeBoard {
  constructor(container, engine) {
    this.container = container;
    this.engine = engine;
    this.tokenMeshes = new Map();
    this.clock = new THREE.Clock();
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
  }

  init() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'game-canvas-3d';
    this.container.appendChild(this.canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xffffff);
    this.scene.fog = null;
    this.camera = new THREE.OrthographicCamera(-7.2, 7.2, 7.2, -7.2, 0.1, 80);
    this.camera.position.set(0, 28, 0);
    this.camera.up.set(0, 0, -1);
    this.camera.lookAt(0, 0, 0);

    this._lights();
    this._board();
    this._dice();
    this._resize();
    this.resizeObserver = new ResizeObserver(() => this._resize());
    this.resizeObserver.observe(this.container);
    this.canvas.addEventListener('pointerup', (event) => this._pick(event));
    this._render();
  }

  _lights() {
    this.scene.add(new THREE.HemisphereLight(0xbdd8ff, 0x080b1c, 2.35));
    const key = new THREE.DirectionalLight(0xe7efff, 4.7);
    key.position.set(-5, 11, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = -10;
    key.shadow.camera.right = 10;
    key.shadow.camera.top = 10;
    key.shadow.camera.bottom = -10;
    this.scene.add(key);
    const rim = new THREE.PointLight(0x5ab9ff, 19, 26, 2);
    rim.position.set(8, 6, -6);
    this.scene.add(rim);
    const warm = new THREE.PointLight(0xff9e5e, 14, 22, 2);
    warm.position.set(-8, 4, 7);
    this.scene.add(warm);
  }

  _mat(color, metalness = 0.1, roughness = 0.35) {
    return new THREE.MeshStandardMaterial({ color, metalness, roughness });
  }

  _woodTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 512, 512);
    gradient.addColorStop(0, '#8a4f2a');
    gradient.addColorStop(0.5, '#62351f');
    gradient.addColorStop(1, '#9b5d31');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 512, 512);
    ctx.globalAlpha = 0.34;
    for (let i = 0; i < 150; i++) {
      const y = Math.random() * 512;
      const wave = 7 + Math.random() * 18;
      ctx.beginPath();
      ctx.moveTo(0, y);
      for (let x = 0; x <= 512; x += 16) {
        ctx.lineTo(x, y + Math.sin(x * 0.025 + i) * wave + Math.sin(x * 0.07) * 2);
      }
      ctx.strokeStyle = i % 4 === 0 ? '#29130b' : '#d18a4a';
      ctx.lineWidth = 0.5 + Math.random() * 2.2;
      ctx.stroke();
    }
    ctx.globalAlpha = 0.22;
    for (let i = 0; i < 16; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      ctx.beginPath();
      ctx.ellipse(x, y, 22 + Math.random() * 35, 5 + Math.random() * 9, Math.random() * 0.2, 0, Math.PI * 2);
      ctx.strokeStyle = '#261008';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2.4, 2.4);
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  _environment() {
    return;
    // A lightweight procedural starfield keeps Android performance stable.
    const starCount = 900;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const cool = new THREE.Color(0x9fc8ff);
    const warm = new THREE.Color(0xffe2ad);
    for (let i = 0; i < starCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 54;
      positions[i * 3 + 1] = (Math.random() - 0.35) * 30;
      positions[i * 3 + 2] = -5 - Math.random() * 28;
      const color = Math.random() > 0.7 ? warm : cool;
      const strength = 0.45 + Math.random() * 0.55;
      colors[i * 3] = color.r * strength;
      colors[i * 3 + 1] = color.g * strength;
      colors[i * 3 + 2] = color.b * strength;
    }
    const starGeometry = new THREE.BufferGeometry();
    starGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.stars = new THREE.Points(
      starGeometry,
      new THREE.PointsMaterial({ size: 0.11, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false })
    );
    this.scene.add(this.stars);

    // A dark spacecraft-like pedestal beneath the wooden board.
    const pedestal = new THREE.Mesh(
      new THREE.CylinderGeometry(8.3, 8.6, 0.42, 64),
      new THREE.MeshPhysicalMaterial({ color: 0x11182d, metalness: 0.82, roughness: 0.2, clearcoat: 0.75 })
    );
    pedestal.position.y = -0.58;
    pedestal.receiveShadow = true;
    this.scene.add(pedestal);
    const energyRing = new THREE.Mesh(
      new THREE.TorusGeometry(8.05, 0.075, 10, 96),
      new THREE.MeshBasicMaterial({ color: 0x56b9ff, transparent: true, opacity: 0.72 })
    );
    energyRing.rotation.x = Math.PI / 2;
    energyRing.position.y = -0.34;
    this.scene.add(energyRing);

    // Comets travel behind the board with glowing heads and long trails.
    this.comets = [];
    const cometColors = [0x8bdcff, 0xffc879, 0xb69cff, 0x7fffc8];
    for (let i = 0; i < 5; i++) {
      const comet = new THREE.Group();
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.12 + i * 0.012, 12, 8),
        new THREE.MeshBasicMaterial({ color: cometColors[i % cometColors.length] })
      );
      const trailLength = 2.5 + i * 0.5;
      const trailGeometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(-trailLength, 0.16, 0),
      ]);
      const trail = new THREE.Line(
        trailGeometry,
        new THREE.LineBasicMaterial({ color: cometColors[i % cometColors.length], transparent: true, opacity: 0.45 })
      );
      comet.add(head, trail);
      comet.position.set(-15 + i * 5.8, 3 + (i % 3) * 2.5, -10 - i * 2.8);
      comet.rotation.z = -0.1 - i * 0.025;
      comet.userData.speed = 2.1 + i * 0.32;
      comet.userData.startY = comet.position.y;
      comet.userData.phase = i * 1.7;
      this.comets.push(comet);
      this.scene.add(comet);
    }
  }

  _box(w, h, d, color, x, y, z, metalness = 0.1, roughness = 0.35, radius = 0) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, 1, 1, 1), this._mat(color, metalness, roughness));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  _disc(radius, height, color, x, y, z, metalness = 0.02, roughness = 0.45, segments = 40) {
    const mesh = new THREE.Mesh(
      new THREE.CylinderGeometry(radius, radius, height, segments),
      this._mat(color, metalness, roughness)
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  _board() {
    this._box(12.9, 0.34, 12.9, 0x20242c, 0, 0, 0, 0.02, 0.48);
    this._box(12.25, 0.16, 12.25, 0xf3ead9, 0, 0.29, 0, 0.01, 0.5);
    this._box(11.55, 0.04, 11.55, 0xfffbef, 0, 0.42, 0, 0, 0.62);

    const center = new THREE.Mesh(
      new THREE.CylinderGeometry(1.22, 1.22, 0.07, 4),
      new THREE.MeshStandardMaterial({ color: 0x2a3040, roughness: 0.42, metalness: 0.02 })
    );
    center.rotation.y = Math.PI / 4;
    center.position.set(0, 0.53, 0);
    center.receiveShadow = true;
    this.scene.add(center);

    const homes = [
      ['red', -3.555, -3.555], ['blue', 3.555, -3.555],
      ['green', 3.555, 3.555], ['yellow', -3.555, 3.555],
    ];
    for (const [color, x, z] of homes) {
      this._box(2.42, 0.08, 2.42, 0x272d39, x, 0.49, z, 0, 0.5);
      this._box(2.16, 0.08, 2.16, COLORS[color], x, 0.55, z, 0.02, 0.38);
      this._box(1.52, 0.07, 1.52, 0xfffbef, x, 0.61, z, 0, 0.5);
      for (const [dx, dz] of [[-0.42, -0.42], [0.42, -0.42], [-0.42, 0.42], [0.42, 0.42]]) {
        this._disc(0.25, 0.08, COLORS[color], x + dx, 0.69, z + dz, 0.04, 0.34, 32);
      }
    }

    const path = this.engine._buildPath();
    path.forEach((p, i) => this._tile(p.row, p.col, this._pathColor(i), i));
    for (const color of Object.keys(COLORS)) {
      for (let i = 0; i < 5; i++) {
        const p = this.engine.getStretchCoords(color, i);
        this._tile(p.row, p.col, COLORS[color]);
      }
    }

    // The center stays clean: only the physical dice occupies this area.
  }

  _pathColor(index) {
    const start = Object.entries(START_CELLS).find(([, value]) => value === index);
    if (start) return COLORS[start[0]];
    if (SAFE_CELLS.has(index)) return 0xffd05c;
    return 0xffffff;
  }

  _starIcon(x, z) {
    const shape = new THREE.Shape();
    const spikes = 5;
    const outer = 0.25;
    const inner = 0.11;
    for (let i = 0; i < spikes * 2; i++) {
      const radius = i % 2 === 0 ? outer : inner;
      const angle = -Math.PI / 2 + i * Math.PI / spikes;
      const px = Math.cos(angle) * radius;
      const py = Math.sin(angle) * radius;
      if (i === 0) shape.moveTo(px, py);
      else shape.lineTo(px, py);
    }
    shape.closePath();

    const star = new THREE.Mesh(
      new THREE.ShapeGeometry(shape),
      new THREE.MeshBasicMaterial({ color: 0x1f2937, side: THREE.DoubleSide })
    );
    star.rotation.x = -Math.PI / 2;
    star.position.set(x, 0.675, z);
    this.scene.add(star);

    const glow = new THREE.Mesh(
      new THREE.CircleGeometry(0.32, 32),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide })
    );
    glow.rotation.x = -Math.PI / 2;
    glow.position.set(x, 0.666, z);
    this.scene.add(glow);
  }

  _tile(row, col, color, pathIndex = null) {
    const p = this.gridToWorld(row, col);
    const border = new THREE.Mesh(
      new THREE.BoxGeometry(0.88, 0.06, 0.88),
      new THREE.MeshStandardMaterial({ color: 0x252b36, roughness: 0.55, metalness: 0 })
    );
    border.position.set(p.x, 0.535, p.z);
    border.receiveShadow = true;
    this.scene.add(border);

    const isNeutral = color === 0xffffff;
    const tile = new THREE.Mesh(
      new THREE.BoxGeometry(0.74, 0.1, 0.74),
      new THREE.MeshPhysicalMaterial({
        color,
        metalness: 0,
        roughness: isNeutral ? 0.42 : 0.32,
        clearcoat: isNeutral ? 0.18 : 0.32,
        clearcoatRoughness: 0.18,
        reflectivity: 0.2,
      })
    );
    tile.position.set(p.x, 0.61, p.z);
    tile.castShadow = true;
    tile.receiveShadow = true;
    this.scene.add(tile);
    if (STAR_SURPRISE_CELLS.has(pathIndex)) this._starIcon(p.x, p.z);
  }

  _dice() {
    this.dice = new THREE.Group();
    const body = new THREE.Mesh(
      new RoundedBoxGeometry(1.24, 1.24, 1.24, 5, 0.16),
      new THREE.MeshPhysicalMaterial({
        color: 0x11121a,
        metalness: 0.42,
        roughness: 0.075,
        clearcoat: 1,
        clearcoatRoughness: 0.018,
        reflectivity: 1,
        iridescence: 0.12,
        iridescenceIOR: 1.35,
      })
    );
    body.castShadow = true;
    body.receiveShadow = true;
    this.dice.add(body);

    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(body.geometry, 24),
      new THREE.LineBasicMaterial({ color: 0x8d79b7, transparent: true, opacity: 0.38 })
    );
    this.dice.add(edges);

    // Opposite sides always total seven: 1-6, 2-5, 3-4.
    this._addDiceFace(1, 'z', 1);
    this._addDiceFace(6, 'z', -1);
    this._addDiceFace(2, 'y', 1);
    this._addDiceFace(5, 'y', -1);
    this._addDiceFace(3, 'x', 1);
    this._addDiceFace(4, 'x', -1);

    this.dice.position.set(0, 2.0, 0);
    this.dice.userData.dice = true;
    this.scene.add(this.dice);
  }

  _addDiceFace(value, axis, sign) {
    const layouts = {
      1: [[0, 0]],
      2: [[-1, 1], [1, -1]],
      3: [[-1, 1], [0, 0], [1, -1]],
      4: [[-1, 1], [1, 1], [-1, -1], [1, -1]],
      5: [[-1, 1], [1, 1], [0, 0], [-1, -1], [1, -1]],
      6: [[-1, 1], [1, 1], [-1, 0], [1, 0], [-1, -1], [1, -1]],
    };
    const face = new THREE.Group();
    const pipGeometry = new THREE.CircleGeometry(0.092, 24);
    const pipMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xf7f5ff,
      emissive: 0x7665a5,
      emissiveIntensity: 0.16,
      roughness: 0.18,
      metalness: 0.05,
      clearcoat: 1,
    });
    for (const [column, row] of layouts[value]) {
      const pip = new THREE.Mesh(pipGeometry, pipMaterial);
      pip.position.set(column * 0.29, row * 0.29, 0.626);
      face.add(pip);
    }
    if (axis === 'z' && sign < 0) face.rotation.y = Math.PI;
    if (axis === 'x') face.rotation.y = sign > 0 ? Math.PI / 2 : -Math.PI / 2;
    if (axis === 'y') face.rotation.x = sign > 0 ? -Math.PI / 2 : Math.PI / 2;
    face.userData.diceFace = value;
    face.userData.pipCount = layouts[value].length;
    this.dice.add(face);
  }

  _diceLandingQuaternion(value) {
    const euler = new THREE.Euler();
    if (value === 1) euler.x = -Math.PI / 2;
    if (value === 6) euler.x = Math.PI / 2;
    if (value === 3) euler.z = Math.PI / 2;
    if (value === 4) euler.z = -Math.PI / 2;
    if (value === 5) euler.x = Math.PI;
    return new THREE.Quaternion().setFromEuler(euler);
  }

  gridToWorld(row, col) {
    return { x: (col - 7) * 0.79, z: (row - 7) * 0.79 };
  }

  syncTokens() {
    if (!this.engine.players?.length) return;
    for (const player of this.engine.players) {
      for (const token of player.tokens) {
        let mesh = this.tokenMeshes.get(token.id);
        if (!mesh) {
          mesh = this._pawn(player.color, token.index);
          mesh.userData.token = token;
          this.tokenMeshes.set(token.id, mesh);
          this.scene.add(mesh);
        }
        const world = this._tokenWorld(token);
        if (!mesh.userData.moving) mesh.position.set(world.x, 0.78, world.z);
        mesh.visible = true;
      }
    }
  }

  _pawn(color, index) {
    const group = new THREE.Group();
    const material = new THREE.MeshPhysicalMaterial({
      color: COLORS[color],
      metalness: 0.12,
      roughness: 0.08,
      clearcoat: 1,
      clearcoatRoughness: 0.025,
      transmission: 0.12,
      transparent: true,
      opacity: 0.96,
      ior: 1.5,
      thickness: 0.55,
      reflectivity: 0.95,
      attenuationColor: new THREE.Color(COLORS[color]),
      attenuationDistance: 1.4,
    });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.46, 0.18, 24), material);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.32, 0.58, 24), material);
    const crown = index % 2 === 0 ? new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 1), material) : new THREE.Mesh(new THREE.SphereGeometry(0.25, 20, 14), material);
    base.position.y = 0.09;
    body.position.y = 0.46;
    crown.position.y = 0.86;
    for (const part of [base, body, crown]) { part.castShadow = true; part.receiveShadow = true; group.add(part); }
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.035, 8, 24), this._mat(0xe8bd5b, 0.95, 0.12));
    band.rotation.x = Math.PI / 2;
    band.position.y = 0.7;
    group.add(band);
    const hitTarget = new THREE.Mesh(
      new THREE.SphereGeometry(0.52, 8, 6),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
    );
    hitTarget.position.y = 0.48;
    group.add(hitTarget);
    return group;
  }

  _tokenWorld(token) {
    let p;
    if (token.isDone()) p = this.engine.getStretchCoords(token.color, token.stretchPos);
    else if (token.isActive()) p = this.engine.getPathCoords(token.pathPos);
    else if (token.isStretch()) p = this.engine.getStretchCoords(token.color, token.stretchPos);
    else {
      const homes = { red:[[2,2],[2,3],[3,2],[3,3]], blue:[[2,11],[2,12],[3,11],[3,12]], green:[[11,11],[11,12],[12,11],[12,12]], yellow:[[11,2],[11,3],[12,2],[12,3]] };
      const h = homes[token.color][token.index];
      p = { row:h[0], col:h[1] };
    }
    return this.gridToWorld(p.row, p.col);
  }

  animateToken(token, movementPath = []) {
    const mesh = this.tokenMeshes.get(token.id);
    if (!mesh) return;
    const steps = Array.isArray(movementPath) && movementPath.length ? movementPath : [this._tokenWorld(token)];
    const points = steps.map((step) => {
      const world = step && typeof step.row === 'number' && typeof step.col === 'number'
        ? this.gridToWorld(step.row, step.col)
        : step;
      return new THREE.Vector3(world.x, 0.78, world.z);
    });
    mesh.userData.moving = true;
    mesh.userData.moveQueue = [mesh.position.clone(), ...points];
    mesh.userData.moveSegment = 0;
    mesh.userData.moveStart = performance.now();
    mesh.userData.stepDuration = 210;
  }

  animateDice(value) {
    this.dice.userData.rollStart = performance.now();
    this.dice.userData.rollValue = value;
    this.dice.userData.targetQuaternion = this._diceLandingQuaternion(value);
    this.dice.userData.landingQuaternion = null;
  }

  setHighlights(tokens) {
    const ids = new Set(tokens.map(t => t.id));
    for (const [id, mesh] of this.tokenMeshes) mesh.userData.highlighted = ids.has(id);
  }

  _pick(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects([...this.tokenMeshes.values(), this.dice], true);
    if (!hits.length) return;
    let object = hits[0].object;
    while (object.parent && !object.userData.token && !object.userData.dice) object = object.parent;
    if (object.userData.token && object.userData.highlighted) this.engine.moveToken(object.userData.token);
    if (object.userData.dice) document.getElementById('btn-roll-dice')?.click();
  }

  _resize() {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.renderer.setSize(width, height, false);
    const aspect = width / height;
    const boardView = width < 600 ? 6.55 : 6.35;
    if (aspect >= 1) {
      this.camera.left = -boardView * aspect;
      this.camera.right = boardView * aspect;
      this.camera.top = boardView;
      this.camera.bottom = -boardView;
    } else {
      this.camera.left = -boardView;
      this.camera.right = boardView;
      this.camera.top = boardView / aspect;
      this.camera.bottom = -boardView / aspect;
    }
    this.camera.position.set(0, 28, 0);
    this.camera.up.set(0, 0, -1);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  _render() {
    this.frame = requestAnimationFrame(() => this._render());
    const now = performance.now();
    const delta = Math.min(this.clock.getDelta(), 0.05);
    if (this.stars) {
      this.stars.rotation.y += delta * 0.004;
      this.stars.position.z += delta * 0.32;
      if (this.stars.position.z > 3) this.stars.position.z = 0;
    }
    for (const comet of this.comets || []) {
      comet.position.x += comet.userData.speed * delta;
      comet.position.y = comet.userData.startY + Math.sin(now * 0.0012 + comet.userData.phase) * 0.35;
      if (comet.position.x > 17) comet.position.x = -17;
    }
    for (const mesh of this.tokenMeshes.values()) {
      const pulse = mesh.userData.highlighted ? 1 + Math.sin(now * 0.009) * 0.08 : 1;
      mesh.scale.setScalar(pulse);
      if (mesh.userData.moving && mesh.userData.moveQueue?.length > 1) {
        const queue = mesh.userData.moveQueue;
        const segment = mesh.userData.moveSegment || 0;
        const from = queue[segment];
        const to = queue[segment + 1];
        const duration = mesh.userData.stepDuration || 210;
        const t = Math.min(1, (now - mesh.userData.moveStart) / duration);
        const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        mesh.position.lerpVectors(from, to, eased);
        mesh.position.y = 0.78 + Math.sin(Math.PI * t) * 0.42;
        if (t >= 1) {
          if (segment + 2 < queue.length) {
            mesh.userData.moveSegment = segment + 1;
            mesh.userData.moveStart = now;
            mesh.position.copy(to);
          } else {
            mesh.position.copy(to);
            mesh.userData.moving = false;
            mesh.userData.moveQueue = null;
          }
        }
      }
    }
    if (this.dice.userData.rollStart) {
      const t = Math.min(1, (now - this.dice.userData.rollStart) / 900);
      if (t < 0.76) {
        this.dice.rotation.set(t * Math.PI * 8, t * Math.PI * 6, t * Math.PI * 4);
      } else {
        if (!this.dice.userData.landingQuaternion) {
          this.dice.userData.landingQuaternion = this.dice.quaternion.clone();
        }
        const landingT = (t - 0.76) / 0.24;
        const eased = 1 - Math.pow(1 - landingT, 3);
        this.dice.quaternion.slerpQuaternions(
          this.dice.userData.landingQuaternion,
          this.dice.userData.targetQuaternion,
          eased
        );
      }
      this.dice.position.y = 2 + Math.sin(Math.PI * t) * 2.2;
      if (t >= 1) {
        this.dice.quaternion.copy(this.dice.userData.targetQuaternion);
        this.dice.userData.rollStart = 0;
      }
    } else {
      this.dice.position.y = 1.75 + Math.sin(now * 0.002) * 0.12;
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.resizeObserver?.disconnect();
    this.renderer?.dispose();
    this.canvas?.remove();
  }
}
