import React from 'react';

interface AudioWaveProps {
  mode: 'live' | 'speaking' | 'idle';
  levels?: number[];
  colorClass?: string;
}

export const AudioWave: React.FC<AudioWaveProps> = ({
  mode,
  levels,
  colorClass = 'bg-teal-600',
}) => {
  const barCount = 16;
  const activeLevels =
    levels && levels.length > 0
      ? levels.slice(0, barCount)
      : Array.from({ length: barCount }, (_, i) =>
          mode === 'idle' ? 0.2 : 0.35 + ((i * 37) % 60) / 100
        );

  return (
    <div
      className="flex items-center justify-center gap-1.5 h-12 px-3"
      aria-hidden="true"
    >
      {activeLevels.map((lvl, idx) => {
        if (mode === 'speaking') {
          return (
            <span
              key={idx}
              className={`w-1.5 rounded-full ${colorClass} speaker-bar`}
              style={{
                height: `${20 + (idx % 4) * 7}px`,
                animationDelay: `${(idx % 5) * 90}ms`,
              }}
            />
          );
        }

        const heightPx = mode === 'idle' ? 8 : Math.round(10 + lvl * 34);
        return (
          <span
            key={idx}
            className={`w-1.5 rounded-full transition-all duration-75 ${colorClass}`}
            style={{ height: `${heightPx}px` }}
          />
        );
      })}
    </div>
  );
};
