import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { AnimatePresence, motion, useMotionValue, useMotionValueEvent, useScroll, useSpring, useTransform, useVelocity, type MotionValue } from 'motion/react'
import { Activity, ArrowRight, AudioLines, BadgeCheck, Check, ChevronDown, Clock3, Gauge, Globe2, Headset, Home, LayoutDashboard, LockKeyhole, Mic, Plane, Plug, ShieldAlert, ShieldCheck, Sparkles, Star, UserRound, UtensilsCrossed, Wrench } from 'lucide-react'
import { Orb } from './Orb'
import { CountUp, Reveal, scrollToTarget, spot } from './fx'
import { languages, samples } from './demo'
import { Brief } from './Brief'

const ease = [0.16, 1, 0.3, 1] as const
const phrases: [string, string][] = [
  ['Hinglish', 'Geyser se paani leak ho raha hai, aaj shaam tak bhej do.'],
  ['Tamil', 'ஏசி குளிர்விக்கவில்லை, நாளை காலை யாராவது வர முடியுமா?'],
  ['English', 'My kitchen tap is leaking. Can someone come at 5?'],
  ['Hindi', 'बिजली का स्विच स्पार्क कर रहा है, जल्दी किसी को भेजिए।'],
  ['Tanglish', 'Fan velai seiyala, inniku evening varuveengala?'],
]

interface LandingProps { paused: boolean; onStudio: () => void; onOps: () => void }

function Float({ x, y, depth, className, delay, children }: { x: MotionValue<number>; y: MotionValue<number>; depth: number; className: string; delay: number; children: ReactNode }) {
  const tx = useTransform(x, value => value * depth * 70)
  const ty = useTransform(y, value => value * depth * 70)
  return <motion.div className={'float-card ' + className} style={{ x: tx, y: ty }} initial={{ opacity: 0, scale: 0.86, filter: 'blur(10px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} transition={{ delay, duration: 1.1, ease }}>
    <div className="float-inner">{children}</div>
  </motion.div>
}

function Caption({ paused }: { paused: boolean }) {
  const [index, setIndex] = useState(0)
  useEffect(() => {
    if (paused) return
    const timer = setInterval(() => setIndex(value => (value + 1) % phrases.length), 3400)
    return () => clearInterval(timer)
  }, [paused])
  return <div className="hero-caption">
    <span className="cap-live"><i />Live caption</span>
    <AnimatePresence mode="wait" initial={false}>
      <motion.p key={index} lang={index === 1 ? 'ta' : index === 3 ? 'hi' : 'en'} initial={{ opacity: 0, y: 10, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -10, filter: 'blur(6px)' }} transition={{ duration: 0.45, ease }}>
        <b>{phrases[index][0]}</b>“{phrases[index][1]}”
      </motion.p>
    </AnimatePresence>
  </div>
}

function Hero({ paused, onStudio }: { paused: boolean; onStudio: () => void }) {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] })
  const px = useMotionValue(0), py = useMotionValue(0)
  const sx = useSpring(px, { stiffness: 55, damping: 16 }), sy = useSpring(py, { stiffness: 55, damping: 16 })
  const auroraY = useTransform(scrollYProgress, [0, 1], [0, 260])
  const floorY = useTransform(scrollYProgress, [0, 1], [0, 140])
  const orbY = useTransform(scrollYProgress, [0, 1], [0, 200])
  const orbScale = useTransform(scrollYProgress, [0, 1], [1, 0.78])
  const cardsY = useTransform(scrollYProgress, [0, 1], [0, -260])
  const copyY = useTransform(scrollYProgress, [0, 1], [0, -140])
  const fade = useTransform(scrollYProgress, [0, 0.7], [1, 0])
  function move(event: ReactPointerEvent<HTMLElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    px.set((event.clientX - box.left) / box.width - 0.5); py.set((event.clientY - box.top) / box.height - 0.5); spot(event)
  }
  const words = ['Home', 'repairs,', 'booked', 'by', 'voice.']
  return <section ref={ref} className="hero" onPointerMove={move} aria-labelledby="hero-title">
    <motion.div className="layer aurora" style={{ y: auroraY }} aria-hidden="true"><span className="blob b1" /><span className="blob b2" /><span className="blob b3" /></motion.div>
    <motion.div className="layer floor" style={{ y: floorY }} aria-hidden="true"><div className="floor-grid" /></motion.div>
    <div className="layer pointer-glow" aria-hidden="true" />
    <motion.div className="layer orb-layer" style={{ y: orbY, scale: orbScale }}><div className="orb-halo" aria-hidden="true" /><Orb paused={paused} /></motion.div>
    <motion.div className="layer cards-layer" style={{ y: cardsY, opacity: fade }} aria-hidden="true">
      <Float x={sx} y={sy} depth={0.9} className="fc-tool" delay={0.9}><span className="fc-label"><Sparkles size={13} />classify_issue</span><strong>Plumbing · urgent today</strong><span className="fc-meta">68 ms <Check size={12} /></span></Float>
      <Float x={sx} y={sy} depth={1.4} className="fc-lang" delay={1.05}><Globe2 size={15} /><span>Hinglish detected</span><span className="fc-bars"><i /><i /><i /><i /></span></Float>
      <Float x={sx} y={sy} depth={0.6} className="fc-pro" delay={1.2}><span className="fc-avatar">RK</span><div><strong>Ravi Kumar</strong><span><Star size={11} fill="currentColor" /> 4.8 · ETA 35 min</span></div></Float>
      <Float x={sx} y={sy} depth={1.15} className="fc-price" delay={1.35}><span className="fc-label">Estimate</span><strong>₹350 – ₹550</strong></Float>
      <Float x={sx} y={sy} depth={0.75} className="fc-ok" delay={1.5}><span className="fc-check"><Check size={14} /></span><span>Read-back confirmed</span></Float>
    </motion.div>
    <motion.div className="hero-copy" style={{ y: copyY, opacity: fade }}>
      <motion.span className="eyebrow" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease }}><span className="eyebrow-dot" />Voice agent for home services, dining and travel · Designed for Gemini Live</motion.span>
      <h1 id="hero-title" aria-label="Home repairs, booked by voice.">
        {words.map((word, index) => <span className="word-mask" key={word} aria-hidden="true"><motion.span className={index >= 3 ? 'grad' : ''} initial={{ y: '110%', rotate: 4 }} animate={{ y: '0%', rotate: 0 }} transition={{ delay: 0.15 + index * 0.08, duration: 1, ease }}>{word}</motion.span></span>)}
      </h1>
      <motion.p className="hero-sub" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.6, duration: 0.9, ease }}>Customers say what they need in Hindi, Tamil, English or anything in between: a plumber, a table for four, a cab to the airport. Saathi finds a partner, quotes a fair range, reads it all back and books only after a clear “haan”.</motion.p>
      <motion.div className="hero-actions" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.75, duration: 0.9, ease }}>
        <button className="cta" onClick={onStudio}><Mic size={17} />Try the Voice Studio<ArrowRight size={16} className="cta-arrow" /></button>
        <button className="ghost" onClick={() => { const story = document.getElementById('how'); if (story) scrollToTarget(story) }}>See how it works</button>
      </motion.div>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.1, duration: 1 }}><Caption paused={paused} /></motion.div>
    </motion.div>
    <motion.div className="scroll-cue" style={{ opacity: fade }} aria-hidden="true"><span>Scroll</span><ChevronDown size={15} /></motion.div>
  </section>
}

function Marquee() {
  const { scrollY } = useScroll()
  const velocity = useVelocity(scrollY)
  const skew = useSpring(useTransform(velocity, [-2500, 0, 2500], [-8, 0, 8]), { stiffness: 220, damping: 40 })
  const row = languages.map(language => <span className="mq-item" key={language}><b>{language}</b>{samples[language][0]}<i>✦</i></span>)
  return <section className="marquee" aria-label="Supported languages: English, Hindi, Hinglish, Tamil and Tanglish">
    <motion.div className="marquee-track" style={{ skewX: skew }} aria-hidden="true"><div className="marquee-group">{row}</div><div className="marquee-group">{row}</div></motion.div>
  </section>
}

const steps = [
  { icon: Mic, title: 'Listen', text: 'Customers speak naturally, mixing languages and correcting themselves mid-sentence. Saathi keeps up.' },
  { icon: Sparkles, title: 'Understand', text: 'Every request is classified by service and urgency. Emergencies skip the queue with safety advice first.' },
  { icon: UserRound, title: 'Match', text: 'Nearby pros, open slots and a clear price range, taken from your systems and never invented.' },
  { icon: AudioLines, title: 'Read back', text: 'Provider, time, address and price are spoken back. Nothing is booked until the customer agrees.' },
  { icon: BadgeCheck, title: 'Confirm', text: 'A single-use token commits the booking. Undo and reschedule stay one sentence away.' },
]

function Screen({ step }: { step: number }) {
  const enter = { initial: { opacity: 0, y: 18, scale: 0.97 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: -14, scale: 0.98 }, transition: { duration: 0.45, ease } }
  if (step === 0) return <motion.div className="scr" key="0" {...enter}>
    <div className="scr-eq">{Array.from({ length: 22 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 7) * -0.13}s` }} />)}</div>
    <div className="bubble user">Bhaiya, geyser leak ho raha hai… aaj shaam <s>6 baje</s> <motion.b initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7 }}>nahi nahi, 5 baje.</motion.b></div>
    <span className="scr-hint"><Mic size={12} />Listening · Hinglish</span>
  </motion.div>
  if (step === 1) return <motion.div className="scr" key="1" {...enter}>
    <div className="tool-card"><span className="mono">classify_issue()</span><div className="chips"><span>Plumbing</span><span>Geyser leak</span><span className="warm">Today 5 PM</span></div>
      <label>Confidence<span className="meter"><motion.i initial={{ width: 0 }} animate={{ width: '94%' }} transition={{ delay: 0.2, duration: 1, ease }} /></span><b>0.94</b></label></div>
    <div className="tool-card dim"><span className="mono">emergency_check()</span><div className="chips"><span className="ok"><ShieldCheck size={12} />No hazard</span></div></div>
  </motion.div>
  if (step === 2) return <motion.div className="scr" key="2" {...enter}>
    {[['RK', 'Ravi Kumar', '4.8', '35 min', true], ['SM', 'Suresh M.', '4.6', '50 min', false]].map(([initials, name, rating, eta, best], index) =>
      <motion.div className={'pro-card ' + (best ? 'best' : '')} key={String(name)} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.1 + index * 0.12, duration: 0.5, ease }}>
        <span className="fc-avatar">{initials}</span><div><strong>{name}</strong><span><Star size={11} fill="currentColor" /> {rating} · ETA {eta}</span></div>{best && <span className="best-tag">Best match</span>}
      </motion.div>)}
    <div className="quote-strip"><span>Estimate</span><strong>₹350 – ₹550</strong><span className="mono">visit fee incl.</span></div>
  </motion.div>
  if (step === 3) return <motion.div className="scr" key="3" {...enter}>
    <div className="bubble agent">Ravi Kumar, today 5–6 PM, Indiranagar, ₹350 to ₹550. Shall I confirm?</div>
    <motion.div className="bubble user" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.8, duration: 0.4 }}>Haan, confirm karo.</motion.div>
    <span className="scr-hint"><LockKeyhole size={12} />Draft held · token issued</span>
  </motion.div>
  return <motion.div className="scr done" key="4" {...enter}>
    <svg viewBox="0 0 120 120" className="done-ring" aria-hidden="true"><circle cx="60" cy="60" r="50" className="track" /><motion.circle cx="60" cy="60" r="50" className="arc" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.9, ease }} /><motion.path d="M40 62 l13 13 l27 -29" className="tick" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.6, duration: 0.5, ease }} /></svg>
    <strong>Booking GS-1043</strong><span>Today, 5–6 PM · Ravi Kumar</span><span className="scr-hint ok"><BadgeCheck size={12} />WhatsApp confirmation sent</span>
  </motion.div>
}

function Story() {
  const ref = useRef<HTMLElement>(null)
  const [step, setStep] = useState(0)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end end'] })
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 30 })
  const phoneRotate = useTransform(scrollYProgress, [0, 1], [-8, 8])
  useMotionValueEvent(scrollYProgress, 'change', value => setStep(Math.min(steps.length - 1, Math.max(0, Math.floor(value * steps.length)))))
  function jump(index: number) {
    const section = ref.current
    if (!section) return
    const top = section.getBoundingClientRect().top + window.scrollY
    scrollToTarget(top + (section.offsetHeight - window.innerHeight) * ((index + 0.5) / steps.length))
  }
  return <section id="how" ref={ref} className="story" aria-labelledby="how-title">
    <div className="story-pin">
      <div className="story-copy">
        <span className="kicker">How it works</span>
        <h2 id="how-title">From a worried call to a <span className="grad">confirmed visit</span> in one conversation.</h2>
        <ol className="steps">
          <motion.span className="steps-rail" style={{ scaleY: progress }} aria-hidden="true" />
          {steps.map((item, index) => <li key={item.title} className={index === step ? 'active' : index < step ? 'past' : ''}>
            <button onClick={() => jump(index)} aria-current={index === step ? 'step' : undefined}><span className="step-icon"><item.icon size={16} /></span><span className="step-body"><strong><em>0{index + 1}</em>{item.title}</strong><span>{item.text}</span></span></button>
          </li>)}
        </ol>
        <p className="story-mobile-step" aria-hidden="true"><strong>0{step + 1} · {steps[step].title}</strong>{steps[step].text}</p>
      </div>
      <div className="story-stage">
        <div className="stage-glow" aria-hidden="true" />
        <motion.div className="phone" style={{ rotateY: phoneRotate }}>
          <div className="phone-notch" />
          <div className="phone-head"><span className="mini-orb" /><div><strong>Saathi</strong><span>{steps[step].title}…</span></div><span className="phone-step">{step + 1}/5</span></div>
          <div className="phone-body" aria-live="polite"><AnimatePresence mode="wait"><Screen step={step} /></AnimatePresence></div>
        </motion.div>
      </div>
    </div>
  </section>
}

function Bento() {
  const cards: { className: string; title: string; text: string; visual: ReactNode }[] = [
    { className: 'b-lang', title: 'Speaks like your customers', text: 'Mirrors Hindi, Tamil, English and the way people actually mix them, with live captions for every turn.', visual: <div className="viz-lang" aria-hidden="true">{['नमस्ते', 'வணக்கம்', 'Hello', 'Kya haal?', 'Eppadi?', 'Sure ji'].map((word, index) => <span key={word} style={{ animationDelay: `${index * -1.1}s` }}>{word}</span>)}<div className="viz-eq">{Array.from({ length: 28 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 9) * -0.11}s` }} />)}</div></div> },
    { className: 'b-safe', title: 'Safety before scheduling', text: 'Gas, sparks or flooding? Safety guidance comes first, then a human coordinator.', visual: <div className="viz-safe" aria-hidden="true"><span className="ring r1" /><span className="ring r2" /><span className="ring r3" /><ShieldAlert size={30} /></div> },
    { className: 'b-token', title: 'No booking without a “yes”', text: 'Drafts hold a single-use token. The server rejects a missing, expired or reused one.', visual: <div className="viz-token" aria-hidden="true"><LockKeyhole size={18} /><span className="mono">tok_7f3a…c91e</span><span className="scan" /></div> },
    { className: 'b-human', title: 'Humans stay in charge', text: 'Unusual or high-value jobs land in an approval queue. The decision is spoken back to the customer.', visual: <div className="viz-approve" aria-hidden="true"><div><span className="mono">GS-1042 · AC compressor</span><strong>₹4,500 – ₹6,000</strong></div><span className="approve-btn"><Check size={14} />Approve</span></div> },
    { className: 'b-fast', title: 'Built for real-time', text: 'Latency is measured on every turn, from end of speech to first audio.', visual: <div className="viz-gauge" aria-hidden="true"><svg viewBox="0 0 120 70"><path d="M10 64 A50 50 0 0 1 110 64" className="g-track" /><path d="M10 64 A50 50 0 0 1 110 64" className="g-fill" pathLength={1} /></svg><span><Gauge size={14} />per-turn</span></div> },
    { className: 'b-log', title: 'Every action on the record', text: 'Tool calls, results and timings stream to the ops dashboard.', visual: <div className="viz-log" aria-hidden="true"><div className="log-roll">{[0, 1].map(copy => <div key={copy}>{['classify_issue  68ms ✓', 'find_providers  124ms ✓', 'get_quote  92ms ✓', 'propose_booking  58ms ✓', 'confirm_booking  74ms ✓', 'escalate_to_human  84ms ⏸'].map(line => <span key={line}>{line}</span>)}</div>)}</div></div> },
  ]
  return <section className="bento-section" aria-labelledby="bento-title">
    <Reveal className="section-head"><span className="kicker">Why it works</span><h2 id="bento-title">Designed for trust, <span className="grad">not just talk.</span></h2></Reveal>
    <div className="bento">{cards.map((card, index) => <Reveal key={card.title} delay={index * 0.06} className={'bento-card ' + card.className}><article onPointerMove={spot}><div className="viz">{card.visual}</div><h3>{card.title}</h3><p>{card.text}</p></article></Reveal>)}</div>
  </section>
}

function Verticals() {
  const groups: { icon: typeof Home; title: string; items: string[]; sample: [string, string]; rule: string }[] = [
    { icon: Home, title: 'Home services', items: ['Plumbing', 'Electrical', 'AC service', 'Cleaning'], sample: ['Hinglish', samples.Hinglish[0]], rule: 'Estimate per job · over ₹3,000 goes to a coordinator' },
    { icon: UtensilsCrossed, title: 'Dining', items: ['Restaurant table'], sample: ['Hinglish', samples.Hinglish[4]], rule: 'Party size and table time · groups over 8 need a manager' },
    { icon: Plane, title: 'Travel', items: ['Cab', 'Train', 'Bus', 'Flight'], sample: ['Tanglish', samples.Tanglish[6]], rule: 'Route, passengers and fare · tickets over ₹10,000 need approval' },
  ]
  return <section className="bento-section verticals-section" aria-labelledby="verticals-title">
    <Reveal className="section-head"><span className="kicker">One number for the household</span><h2 id="verticals-title">Repairs, tables and tickets. <span className="grad">One conversation.</span></h2><p>The same agent, the same safety rules and the same spoken “haan”, whatever the customer wants to book, in Bengaluru and Delhi NCR.</p></Reveal>
    <div className="bento">{groups.map((group, index) => <Reveal key={group.title} delay={index * 0.08} className="bento-card vertical-card"><article onPointerMove={spot}>
      <span className="vertical-icon"><group.icon size={22} /></span><h3>{group.title}</h3>
      <div className="vertical-chips">{group.items.map(item => <span key={item}>{item}</span>)}</div>
      <blockquote><em>{group.sample[0]}</em>“{group.sample[1]}”</blockquote>
      <p>{group.rule}</p>
    </article></Reveal>)}</div>
    <Reveal className="vertical-note"><Plug size={15} /><span>Restaurant and travel partners are demo connectors. Each is one swappable class on the server, ready for a real reservation, cab or ticketing API without changing the agent.</span></Reveal>
  </section>
}

function Stats() {
  const items: [number, string, string, string][] = [[5, '', '', 'languages and mixes'], [12, '', '', 'focused agent tools'], [9, '', '', 'kinds of booking'], [0, '', '', 'bookings without a spoken yes']]
  return <section className="stats" aria-label="Demo at a glance">{items.map(([value, prefix, suffix, label], index) => <Reveal key={label} delay={index * 0.08} className="stat"><strong><CountUp value={value} prefix={prefix} suffix={suffix} /></strong><span>{label}</span></Reveal>)}</section>
}

function OpsPreview({ onOps }: { onOps: () => void }) {
  const ref = useRef<HTMLElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] })
  const rotateX = useTransform(scrollYProgress, [0, 1], [32, 0])
  const scale = useTransform(scrollYProgress, [0, 1], [0.84, 1])
  const y = useTransform(scrollYProgress, [0, 1], [80, 0])
  const rows: [string, string, string, string][] = [['classify_issue', 'Plumbing · routine', 'GS-1043', '68 ms'], ['find_providers', 'Ravi Kumar · Indiranagar', 'GS-1043', '124 ms'], ['get_quote', '₹4,500 – ₹6,000 · approval', 'GS-1042', '92 ms'], ['propose_booking', 'Draft ready for read-back', 'GS-1043', '58 ms'], ['confirm_booking', 'Booking confirmed', 'GS-1041', '74 ms']]
  return <section ref={ref} className="ops-preview" aria-labelledby="ops-title">
    <Reveal className="section-head"><span className="kicker">Coordinator view</span><h2 id="ops-title">See every decision <span className="grad">as it happens.</span></h2><p>A live timeline of agent actions, latency, approvals and handoffs, ready to project during a demo.</p></Reveal>
    <div className="tilt-stage"><motion.div className="tilt" style={{ rotateX, scale, y }}>
      <div className="mock-bar"><i /><i /><i /><span>GharSaathi · Operations</span></div>
      <div className="mock-body">
        <div className="mock-metrics">{[[BadgeCheck, 'Completed', '24'], [Gauge, 'Latency', '412 ms'], [Clock3, 'Avg. booking', '38 s'], [Headset, 'Queue', '02']].map(([Icon, label, value]) => { const I = Icon as typeof Gauge; return <div key={String(label)}><span><I size={13} />{String(label)}</span><strong>{String(value)}</strong></div> })}</div>
        <div className="mock-split">
          <div className="mock-timeline"><span className="mock-title"><Activity size={13} />Action timeline</span>{rows.map(([tool, detail, id, ms], index) => <motion.div className="mock-row" key={tool} initial={{ opacity: 0, x: -16 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: 0.3 + index * 0.12, duration: 0.5, ease }}><span className={'dot ' + (tool === 'get_quote' ? 'hold' : '')} /><b className="mono">{tool}</b><span>{detail}</span><em>{id}</em><i className="mono">{ms}</i></motion.div>)}</div>
          <div className="mock-queue"><span className="mock-title"><Headset size={13} />Approval queue</span><div className="mq-card"><span className="mono">GS-1042 / ESTIMATE</span><strong>AC service</strong><span>Estimate exceeds ₹3,000</span><div><span className="approve-btn"><Check size={13} />Approve</span><span className="reject-btn">Reject</span></div></div></div>
        </div>
      </div>
    </motion.div><div className="tilt-shadow" aria-hidden="true" /></div>
    <div className="center"><button className="ghost light" onClick={onOps}><LayoutDashboard size={16} />Open the Operations dashboard</button></div>
  </section>
}

function Closing({ paused, onStudio, onOps }: LandingProps) {
  return <section className="closing" aria-labelledby="closing-title">
    <div className="closing-orb" aria-hidden="true"><Orb paused={paused} energy={0.6} /></div>
    <Reveal><h2 id="closing-title">Hear it for <span className="grad">yourself.</span></h2><p>Run a booking end to end, then watch it land in the coordinator view.</p>
      <div className="hero-actions center"><button className="cta" onClick={onStudio}><Mic size={17} />Open Voice Studio<ArrowRight size={16} className="cta-arrow" /></button><button className="ghost" onClick={onOps}><Wrench size={16} />View operations</button></div></Reveal>
  </section>
}

export function Landing(props: LandingProps) {
  const { scrollYProgress } = useScroll()
  const bar = useSpring(scrollYProgress, { stiffness: 140, damping: 30, restDelta: 0.001 })
  return <div className="landing">
    <motion.div className="read-progress" style={{ scaleX: bar }} aria-hidden="true" />
    <Hero paused={props.paused} onStudio={props.onStudio} />
    <Marquee />
    <Brief onOps={props.onOps} />
    <Verticals />
    <Story />
    <Bento />
    <Stats />
    <OpsPreview onOps={props.onOps} />
    <Closing {...props} />
  </div>
}
