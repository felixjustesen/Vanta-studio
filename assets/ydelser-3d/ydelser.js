// Vanta Studio · Ydelser. The service links work independently of the renderer.
const asset = name => '/assets/ydelser-3d/' + name
const touch = matchMedia('(max-width: 860px), (hover: none), (pointer: coarse)')
const calm = matchMedia('(prefers-reduced-motion: reduce)')

function mount(section) {
  const box = section.querySelector('.vy-scene')
  const poster = box.querySelector('img')
  const rows = [...section.querySelectorAll('.vy-row')]
  let choice = 0, view, started = false, nearby = false, scrollFrame = 0
  section.classList.add('enhanced')

  function select(index) {
    if (choice === index) return
    rows[choice].classList.remove('is-active')
    rows[index].classList.add('is-active')
    choice = index
    if (view) view.move(index)
    else poster.src = asset(rows[index].dataset.shape + '.webp')
  }

  rows.forEach((row, i) => {
    row.addEventListener('pointerenter', event => {
      if (!touch.matches && event.pointerType !== 'touch') select(i)
    })
    row.addEventListener('focus', () => select(i))
  })

  function scrollChoice() {
    scrollFrame = 0
    if (!nearby || !touch.matches) return
    const focused = rows.findIndex(row => row.matches(':focus-visible'))
    if (focused >= 0) return select(focused)
    const header = parseFloat(getComputedStyle(section).getPropertyValue('--vy-top')) || 0
    const bottom = header + box.offsetHeight
    // Keep the first heading active until it has almost passed under the sculpture.
    const target = bottom + Math.min(rows[0].offsetHeight * .64, Math.max(0, innerHeight - bottom) * .4)
    let best = Infinity, picked = 0
    rows.forEach((row, index) => {
      const rect = row.getBoundingClientRect()
      const distance = Math.abs(rect.top + rect.height / 2 - target)
      if (distance < best) { best = distance; picked = index }
    })
    select(picked)
  }
  function queueScroll() {
    if (nearby && touch.matches && !scrollFrame) scrollFrame = requestAnimationFrame(scrollChoice)
  }
  window.addEventListener('scroll', queueScroll, {passive: true})
  window.addEventListener('resize', queueScroll)
  touch.addEventListener('change', queueScroll)
  section.addEventListener('pointermove', event => {
    if (!view || touch.matches || calm.matches || event.pointerType !== 'mouse') return
    const rect = box.getBoundingClientRect()
    const x = Math.max(-1, Math.min(1, (event.clientX - rect.left) / rect.width * 2 - 1))
    const y = Math.max(-1, Math.min(1, (event.clientY - rect.top) / rect.height * 2 - 1))
    view.tilt(x, y)
  }, {passive:true})
  section.addEventListener('pointerleave', () => view?.tilt(0, 0))

  function staticView() {
    view?.stop()
    view = undefined
    poster.src = asset(rows[choice].dataset.shape + '.webp')
    box.querySelector('canvas')?.remove()
  }
  async function start() {
    if (!nearby || started || calm.matches) return
    started = true
    try {
      view = await createView(box, () => choice, staticView)
      view.visible(nearby)
    } catch (error) {
      staticView()
      console.warn('Vanta Ydelser – viser stillbilleder.', error)
    }
  }
  calm.addEventListener('change', () => {
    if (!calm.matches) start()
    view?.move(choice, true)
  })
  const observer = new IntersectionObserver(([entry]) => {
    nearby = entry.isIntersecting
    scrollChoice()
    view?.visible(nearby)
    start()
  }, {rootMargin:'120px 0px'})
  observer.observe(section)
}

async function createView(box, selected, lost) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('webgl2', {alpha:false, antialias:true, powerPreference:'low-power'})
  if (!context) throw Error('WebGL 2')
  const [T, {GLTFLoader}, {HDRLoader}] = await Promise.all([
    import('three'),
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/loaders/HDRLoader.js')
  ])
  const [gltf, hdr] = await Promise.all([
    new GLTFLoader().loadAsync(asset('lameller.glb')),
    new HDRLoader().loadAsync(asset('lys.hdr'))
  ])
  const scene = new T.Scene(), camera = gltf.cameras[0]
  hdr.mapping = T.EquirectangularReflectionMapping
  scene.environment = hdr
  const leaves = []
  gltf.scene.traverse(node => { if (node.isMesh && node.userData.poses) leaves.push(node) })
  leaves.sort((a, b) => a.userData.index - b.userData.index)
  const {geometry, material} = leaves[0]
  material.side = T.FrontSide
  const piece = new T.InstancedMesh(geometry, material, leaves.length)
  piece.instanceMatrix.setUsage(T.DynamicDrawUsage)
  piece.frustumCulled = false
  scene.add(piece)

  const renderer = new T.WebGLRenderer({canvas, context, antialias:true})
  renderer.outputColorSpace = T.SRGBColorSpace
  renderer.toneMapping = T.ACESFilmicToneMapping
  renderer.toneMappingExposure = .86
  renderer.setClearColor(0x000000)
  scene.environmentRotation.y = -.12

  // Each exported leaf carries four sets of position / quaternion / scale in glTF coordinates.
  function pose(a, k, tone) {
    return {
      point: new T.Vector3().fromArray(a, k),
      rotation: new T.Quaternion().fromArray(a, k+3).normalize(),
      size: new T.Vector3().fromArray(a, k+7),
      tone
    }
  }
  function copy(to, from) {
    to.point.copy(from.point)
    to.rotation.copy(from.rotation)
    to.size.copy(from.size)
    to.tone = from.tone
  }
  let goal = selected(), progress = 1, startAt = 0, visible = false, frame = 0
  let yaw = 0, pitch = 0, stamp = 0
  const slats = leaves.map(({userData: {poses, tones}}, i) => ({
    targets: tones.map((tone, j) => pose(poses, j*10, tone)),
    now: pose(poses, goal*10, tones[goal]),
    from: pose(poses, goal*10, tones[goal]),
    delay: 0, twist: Math.sin(i*.83), bend: Math.sin(i*.78)
  }))
  const matrix = new T.Matrix4(), spin = new T.Quaternion()
  const y = new T.Vector3(0,1,0), silver = new T.Color()
  function draw() {
    slats.forEach(({targets, from, now, twist, bend, delay}, i) => {
      const to = targets[goal]
      const u = T.MathUtils.clamp((progress-delay)/.8, 0, 1)
      if (u >= 1) copy(now, to)
      else {
        const t = u*u*u*(10 + u*(6*u - 15))
        const arc = Math.sin(t*Math.PI)
        now.point.lerpVectors(from.point, to.point, t).multiplyScalar(1+.10*arc)
        now.point.z += arc*.26*bend
        now.rotation.slerpQuaternions(from.rotation, to.rotation, t)
          .premultiply(spin.setFromAxisAngle(y, arc*.72*twist))
        now.size.lerpVectors(from.size, to.size, t).multiplyScalar(1-.37*arc)
        // The large, thin front panel folds away before crossing the other fins.
        if (i===60) now.size.multiplyScalar(1-.83*arc)
        now.tone = T.MathUtils.lerp(from.tone, to.tone, t)
      }
      piece.setMatrixAt(i, matrix.compose(now.point, now.rotation, now.size))
      const shade = Math.pow(now.tone,1.3) * Math.max(.19,1+.51*(now.point.z-.3))
      piece.setColorAt(i, silver.setScalar(shade))
    })
    piece.instanceMatrix.needsUpdate = piece.instanceColor.needsUpdate = true
    renderer.render(scene, camera)
  }
  function update(time) {
    frame = 0
    if (!visible) return
    progress = Math.min(1, Math.max(progress, (time-startAt)/930))
    if (calm.matches || touch.matches) yaw = pitch = 0
    const weight = calm.matches ? 1 : 1 - Math.exp(-Math.min(42, time - stamp) / 135)
    stamp = time
    piece.rotation.y += (yaw - piece.rotation.y) * weight
    piece.rotation.x += (pitch - piece.rotation.x) * weight
    draw()
    const turning = Math.abs(piece.rotation.y-yaw) + Math.abs(piece.rotation.x-pitch) > .0004
    if (progress < 1 || turning) frame = requestAnimationFrame(update)
  }
  function schedule() {
    if (visible && !frame) frame = requestAnimationFrame(update)
  }
  function move(index, instant = false) {
    // Start at the actual last displayed state, including on a fast direction change.
    for (const leaf of slats) {
      copy(leaf.from, leaf.now)
      leaf.delay = T.MathUtils.clamp(.10 + leaf.now.point.x*.043 + leaf.bend*.025, 0, .20)
    }
    goal = index
    startAt = performance.now()
    progress = instant || calm.matches || !visible ? 1 : 0
    schedule()
  }
  function size() {
    const n = Math.min(1152, Math.round(box.clientWidth * Math.min(devicePixelRatio, 2)))
    if (n && canvas.width !== n) renderer.setSize(n,n,false)
    schedule()
  }
  const resize = new ResizeObserver(size)
  size()
  draw()
  box.append(canvas)
  resize.observe(box)
  canvas.addEventListener('webglcontextlost', lost, {once:true})
  return {
    move,
    tilt(x, y) {
      yaw = .075 * x
      pitch = .055 * y
      schedule()
    },
    visible(on) { visible = on; schedule() },
    stop() {
      visible = false
      cancelAnimationFrame(frame)
      resize.disconnect()
      geometry.dispose()
      material.dispose()
      hdr.dispose()
      piece.dispose()
      renderer.dispose()
    }
  }
}

document.querySelectorAll('[data-vanta-ydelser]').forEach(mount)
