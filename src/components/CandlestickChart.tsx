import React, { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  createChart,
  HistogramSeries,
  LineSeries,
  type IChartApi,
  type Time,
} from 'lightweight-charts';
import type { CandlePoint } from '../types/af';

interface CandlestickChartProps {
  candles: CandlePoint[];
  sma20?: Array<number | null>;
  sma50?: Array<number | null>;
  bbUpper?: Array<number | null>;
  bbLower?: Array<number | null>;
  height?: number;
}

export const CandlestickChart: React.FC<CandlestickChartProps> = ({
  candles,
  sma20,
  sma50,
  bbUpper,
  bbLower,
  height = 380,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || candles.length === 0) return;

    const chart: IChartApi = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0B1120' },
        textColor: '#94A3B8',
        fontFamily: "'JetBrains Mono', monospace",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.08)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.08)' },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.16)',
        timeVisible: true,
      },
      crosshair: {
        vertLine: { color: 'rgba(59, 130, 246, 0.45)', width: 1 },
        horzLine: { color: 'rgba(59, 130, 246, 0.45)', width: 1 },
      },
      width: container.clientWidth,
      height,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#16A34A',
      downColor: '#DC2626',
      borderVisible: false,
      wickUpColor: '#16A34A',
      wickDownColor: '#DC2626',
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    volumeSeries.setData(
      candles.map((c) => ({
        time: c.time as Time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(22, 163, 74, 0.25)' : 'rgba(220, 38, 38, 0.25)',
      }))
    );

    const addOverlayLine = (values: Array<number | null> | undefined, color: string, lineWidth: 1 | 2 = 1) => {
      if (!values) return;
      const lineData = candles
        .map((c, idx) => (values[idx] !== null && values[idx] !== undefined ? { time: c.time as Time, value: values[idx]! } : null))
        .filter((pt): pt is { time: Time; value: number } => pt !== null);
      if (lineData.length === 0) return;
      const line = chart.addSeries(LineSeries, { color, lineWidth, priceLineVisible: false });
      line.setData(lineData);
    };

    addOverlayLine(sma20, '#3B82F6', 2);
    addOverlayLine(sma50, '#F59E0B', 2);
    addOverlayLine(bbUpper, 'rgba(148, 163, 184, 0.45)', 1);
    addOverlayLine(bbLower, 'rgba(148, 163, 184, 0.45)', 1);

    chart.timeScale().fitContent();

    const resizeObserver = new ResizeObserver((entries) => {
      if (entries[0]) {
        chart.applyOptions({ width: entries[0].contentRect.width });
      }
    });
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      chart.remove();
    };
  }, [candles, sma20, sma50, bbUpper, bbLower, height]);

  if (candles.length === 0) {
    return (
      <div
        style={{ height }}
        className="w-full rounded-lg bg-[#0B1120] border border-slate-800/80 flex flex-col items-center justify-center text-center p-6"
      >
        <p className="text-sm font-medium text-slate-300">No Price Candle Data Available</p>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          Connect an authorized Upstox token in Administration or import verified OHLCV CSV/JSON candles in Historical Analysis to render interactive TradingView charts.
        </p>
      </div>
    );
  }

  return <div ref={containerRef} className="w-full rounded-lg overflow-hidden border border-slate-800/80" />;
};
