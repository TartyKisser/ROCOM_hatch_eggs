import React, { useEffect, useState } from 'react'
import wishes from '../assets/s6-wishes.webp'
import wishesMobile from '../assets/s6-wishes-mobile.webp'
import wings from '../assets/s6-wings.webp'
import studio from '../assets/s6-studio.webp'
import studioMobile from '../assets/s6-studio-mobile.webp'
import './home-wallpaper.css'

const slides = [
  { id: 'wishes', name: '共绘祈愿', src: wishes, mobile: wishesMobile },
  { id: 'wings', name: '紫翼精灵', src: wings },
  { id: 'studio', name: '绘梦屋', src: studio, mobile: studioMobile },
]
const interval = 6000

export function HomeWallpaper() {
  const [paused, setPaused] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [loaded, setLoaded] = useState([])
  const [{ selected, previous }, setSlide] = useState({ selected: 0, previous: null })
  const current = loaded[selected] === false ? loaded.indexOf(true) : selected

  useEffect(() => {
    if (paused || !loaded[current]) return
    // Wait for the next image on a slow connection. Skip only confirmed failures.
    let next = (current + 1) % slides.length
    while (loaded[next] === false) next = (next + 1) % slides.length
    if (next === current || !loaded[next]) return
    const timer = setInterval(() => {
      if (!document.hidden) setSlide({ selected: next, previous: current })
    }, interval)
    return () => clearInterval(timer)
  }, [current, loaded, paused])

  function markLoaded(index, success) {
    setLoaded(state => {
      const updated = state.slice()
      updated[index] = success
      return updated
    })
  }

  return (
    <>
      <div className="site-wallpaper home-wallpaper" aria-hidden="true" data-started={previous !== null}>
        {slides.map((slide, index) => (
          <picture key={slide.id} className={`wallpaper-${slide.id}`}
            data-current={index === current} data-previous={index === previous}>
            {slide.mobile && <source media="(max-width: 560px)" srcSet={slide.mobile} />}
            <img src={slide.src} alt="" fetchPriority={index === 0 ? 'high' : 'low'}
              onLoad={() => markLoaded(index, true)} onError={() => markLoaded(index, false)} />
          </picture>
        ))}
      </div>
      <div className="wallpaper-controls" role="group" aria-label="首页壁纸轮播">
        {slides.map((slide, index) => (
          <button key={slide.id} type="button" aria-label={`切换到${slide.name}`} title={slide.name}
            aria-pressed={index === current} disabled={!loaded[index]}
            onClick={() => index !== current && setSlide({ selected: index, previous: current })} />
        ))}
        <button type="button" className="wallpaper-playback" data-paused={paused}
          aria-label={paused ? '播放壁纸轮播' : '暂停壁纸轮播'} title={paused ? '继续播放' : '暂停轮播'}
          onClick={() => setPaused(!paused)} />
      </div>
    </>
  )
}
