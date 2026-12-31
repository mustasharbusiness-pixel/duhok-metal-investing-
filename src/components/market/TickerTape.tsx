'use client'

import { useEffect, useRef } from 'react'

/** Live gold/silver spot-price ticker, powered by TradingView's official embeddable ticker-tape
 *  widget (no API key, no backend). Purely informational: it has no connection to the admin's
 *  own daily USD price rates, which remain the sole basis for investor balance valuation. */
export function TickerTape() {
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    container.innerHTML = ''

    const widget = document.createElement('div')
    widget.className = 'tradingview-widget-container__widget'

    const script = document.createElement('script')
    script.src = 'https://s3.tradingview.com/external-embedding/embed-widget-ticker-tape.js'
    script.type = 'text/javascript'
    script.async = true
    script.innerHTML = JSON.stringify({
      symbols: [
        { proName: 'OANDA:XAUUSD', title: 'Gold · XAU/USD' },
        { proName: 'OANDA:XAGUSD', title: 'Silver · XAG/USD' },
        { proName: 'FX_IDC:USDIQD', title: 'USD/IQD' },
      ],
      showSymbolLogo: true,
      isTransparent: true,
      displayMode: 'adaptive',
      colorTheme: 'dark',
      locale: 'en',
    })

    container.appendChild(widget)
    container.appendChild(script)
  }, [])

  return (
    <div
      className="tradingview-widget-container border-b border-brand-gold-dark/20 bg-brand-surface"
      ref={containerRef}
    />
  )
}
