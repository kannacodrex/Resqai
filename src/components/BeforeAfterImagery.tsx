import React, { useState } from 'react';
import { Eye, Layers } from 'lucide-react';

const SAT_PRE = '/src/assets/images/sat_pre_chennai_1796097414487.jpg';
const SAT_POST = '/src/assets/images/sat_post_chennai_1796097415176.jpg';
const SAT_SAR = '/src/assets/images/sat_sar_chennai_1796097416222.jpg';

interface BeforeAfterImageryProps {
  sarEnabled: boolean;
  onToggleSar: (val: boolean) => void;
}

export const BeforeAfterImagery: React.FC<BeforeAfterImageryProps> = ({ sarEnabled, onToggleSar }) => {
  const [sliderPos, setSliderPos] = useState(52);
  const [showOverlay, setShowOverlay] = useState(true);
  const [imgError, setImgError] = useState(false);

  const afterSrc = sarEnabled ? SAT_SAR : SAT_POST;

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Pre / Post Satellite & SAR Comparison (Sample data)
          </h3>
          <p className="text-xs text-slate-500">
            {sarEnabled
              ? 'Sample Sentinel-1 radar fills optical cloud gaps'
              : 'Drag slider to compare sample pre-storm baseline vs post-storm flood extent'}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleSar(!sarEnabled)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              sarEnabled
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            {sarEnabled ? 'SAR Fill Active' : 'Enable SAR Fill'}
          </button>
          <button
            type="button"
            onClick={() => setShowOverlay(!showOverlay)}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              showOverlay
                ? 'bg-teal-700 text-white border-teal-700'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            Flood Vectors
          </button>
        </div>
      </div>

      <div className="relative w-full aspect-[16/9] max-h-[320px] rounded-lg overflow-hidden bg-slate-900 border border-slate-200 select-none">
        {imgError ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-slate-300 text-xs p-4 text-center">
            <span>Sample satellite imagery preview unavailable.</span>
          </div>
        ) : (
          <>
            <img
              src={afterSrc}
              alt={sarEnabled ? 'Sample Sentinel-1 SAR flood backscatter' : 'Sample post-disaster Chennai satellite view'}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div
              className="absolute inset-0 overflow-hidden"
              style={{ clipPath: `inset(0 ${100 - sliderPos}% 0 0)` }}
            >
              <img
                src={SAT_PRE}
                alt="Sample pre-disaster dry Chennai satellite baseline"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>
          </>
        )}

        {showOverlay && (
          <svg viewBox="0 0 400 225" className="absolute inset-0 w-full h-full pointer-events-none">
            <rect
              x="65"
              y="98"
              width="190"
              height="38"
              fill="rgba(220,38,38,0.22)"
              stroke="#DC2626"
              strokeWidth="1.5"
              strokeDasharray="4 2"
            />
            <text x="70" y="92" fill="#FFFFFF" fontSize="9" fontWeight="600" style={{ textShadow: '0 1px 2px #000' }}>
              Velachery Arterial Flood (0.92m · Sample)
            </text>
            <rect x="275" y="34" width="76" height="90" fill="rgba(234,88,12,0.20)" stroke="#EA580C" strokeWidth="1.5" />
            <text x="272" y="28" fill="#FFFFFF" fontSize="9" fontWeight="600" style={{ textShadow: '0 1px 2px #000' }}>
              Canal Overflow
            </text>
          </svg>
        )}

        <div className="absolute top-0 bottom-0 w-0.5 bg-white shadow" style={{ left: `${sliderPos}%` }}>
          <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-white text-slate-900 shadow-md flex items-center justify-center text-[10px] font-bold">
            ↔
          </div>
        </div>

        <div className="absolute bottom-2 left-2 bg-slate-950/75 text-white text-[11px] px-2 py-0.5 rounded">
          Pre-Storm (Sample)
        </div>
        <div className="absolute bottom-2 right-2 bg-slate-950/75 text-white text-[11px] px-2 py-0.5 rounded">
          {sarEnabled ? 'Sentinel-1 SAR (Sample)' : 'Post-Storm (Sample)'}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-3">
        <label htmlFor="before-after-range" className="text-xs text-slate-600 whitespace-nowrap">
          Swipe Comparison
        </label>
        <input
          id="before-after-range"
          type="range"
          min={5}
          max={95}
          value={sliderPos}
          onChange={(e) => setSliderPos(Number(e.target.value))}
          className="w-full accent-teal-700"
        />
        <span className="text-xs font-mono tabular-nums text-slate-700 w-10 text-right">{sliderPos}%</span>
      </div>
    </div>
  );
};
