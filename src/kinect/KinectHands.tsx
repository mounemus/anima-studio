/**
 * Bouton « Kinect » des panneaux d'atelier (affiché sous le bouton Leap) : les mains viennent du Kinect,
 * à distance, à la place de la caméra. Lever la main = curseur, fermer la main = pincer, baisser le bras = lâcher.
 */
import { useEffect } from 'react'
import { useKinect, connectKinect, turnKinectOff, autoConnectKinect, setKinectSettings } from './link'

export function KinectHands({ accent = '#35e0c8' }: { accent?: string }) {
  const k = useKinect()
  useEffect(() => { autoConnectKinect() }, [])
  const on = k.status === 'on' && k.settings.hands, busy = k.status === 'connecting'
  const toggle = () => {
    if (on) { setKinectSettings({ hands: false }); return }
    setKinectSettings({ hands: true })
    if (k.status !== 'on' && !busy) connectKinect()
  }
  const box: React.CSSProperties = { border: `1px solid ${on ? accent : 'rgba(255,255,255,0.18)'}`, borderRadius: 8, padding: 10, marginBottom: 12, background: on ? 'rgba(255,255,255,0.06)' : 'transparent' }
  const line: React.CSSProperties = { fontSize: 11, lineHeight: 1.35, marginTop: 6 }
  return (
    <div style={box}>
      <button onClick={toggle} aria-pressed={on} style={{ width: '100%', boxSizing: 'border-box', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 6, padding: 8, cursor: 'pointer', fontWeight: 600, fontSize: 13, justifyContent: 'center', background: on ? accent : 'rgba(255,255,255,0.1)', color: on ? '#000' : '#fff' }}>
        🧍 Kinect {on ? '— mains à distance (couper)' : busy ? '— recherche…' : '— mains à distance'}
      </button>
      {k.message && <div role="status" style={{ ...line, color: '#ffb86b' }}>{k.message}</div>}
      {on && k.live && <div role="status" style={{ ...line, color: k.inZone ? '#7ddc9a' : '#9a9aa5' }}>
        {!k.grip ? "Ce pont ne reconnaît pas la main fermée : il lui faut le « Developer Toolkit 1.8 » de Microsoft."
          : k.inZone ? `${k.inZone} main${k.inZone > 1 ? 's' : ''} dans la zone. Fermer la main = pincer.`
          : k.who ? 'Lève une main devant toi : elle devient le curseur. Ferme-la pour pincer, baisse le bras pour lâcher.'
          : 'Personne en vue : tiens-toi debout entre 1,5 et 3 m du Kinect, corps entier visible.'}
      </div>}
      {on && k.live && <button onClick={turnKinectOff} style={{ ...line, background: 'transparent', border: 'none', color: '#888', cursor: 'pointer', padding: 0, textDecoration: 'underline' }}>Débrancher le Kinect</button>}
    </div>
  )
}
