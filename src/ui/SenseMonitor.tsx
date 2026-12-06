import { useEffect, useState } from 'react'
import { senseBus } from '../senses/SenseBus'

const KEY = 'digiart:mapping:capteurs'

export function SenseMonitor() {
  const [, tick] = useState(0)
  // Replié, il ne couvre plus la scène : une pastille dans le coin, qu'un clic rouvre. Le choix est gardé.
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(KEY) !== '0' } catch { return true } })
  const toggle = () => setOpen((x) => { try { localStorage.setItem(KEY, x ? '0' : '1') } catch { /* stockage fermé */ } return !x })
  useEffect(() => {
    if (!open) return
    const id = setInterval(() => tick((x) => x + 1), 80)
    return () => clearInterval(id)
  }, [open])

  const h = senseBus.hands
  const a = senseBus.audio
  const l = senseBus.light
  const m = senseBus.midi
  // count active notes / cc
  let activeNotes = 0
  for (let i = 0; i < 128; i++) if (m.notes[i] > 0) activeNotes++
  const ccMax = Math.max(m.cc[1] ?? 0, m.cc[2] ?? 0, m.cc[7] ?? 0, m.cc[11] ?? 0, m.mod)

  if (!open) return <button className="sense-monitor sense-monitor--closed" onClick={toggle} title="Afficher les niveaux des capteurs">Capteurs ▸</button>

  return (
    <div className="sense-monitor">
      <button className="sense-monitor-close" onClick={toggle} title="Replier : dégage la scène" aria-label="Replier les niveaux des capteurs">×</button>
      <div className="sense-row">
        <span><span className={`dot ${h.detected ? 'on' : 'off'}`} />Main</span>
        <div className="bar"><div className="bar-fill" style={{ width: `${h.pinch * 100}%` }} /></div>
      </div>
      <div className="sense-row">
        <span>Grave</span>
        <div className="bar"><div className="bar-fill" style={{ width: `${a.bass * 100}%` }} /></div>
      </div>
      <div className="sense-row">
        <span>Médium</span>
        <div className="bar"><div className="bar-fill" style={{ width: `${a.mid * 100}%` }} /></div>
      </div>
      <div className="sense-row">
        <span>Aigu</span>
        <div className="bar"><div className="bar-fill" style={{ width: `${a.high * 100}%` }} /></div>
      </div>
      <div className="sense-row">
        <span>Lumière</span>
        <div className="bar"><div className="bar-fill" style={{ width: `${l.brightness * 100}%` }} /></div>
      </div>
      <div className="sense-row">
        <span title={m.available ? `MIDI ${m.device || 'connecté'}` : 'MIDI inactif'}>
          <span className={`dot ${m.available ? (activeNotes > 0 || ccMax > 0.01 ? 'on' : '') : 'off'}`} style={!m.available ? { opacity: 0.4 } : undefined} />
          MIDI{m.available && activeNotes > 0 ? ` (${activeNotes})` : ''}
        </span>
        <div className="bar"><div className="bar-fill" style={{ width: `${(m.available ? ccMax : 0) * 100}%` }} /></div>
      </div>
    </div>
  )
}
