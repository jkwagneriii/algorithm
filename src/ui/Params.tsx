import { useState } from 'react';
import { Scrub } from './Scrub';
import { LIMITS, type FlatParams } from '../sim/species';

const DEG = 180 / Math.PI;

/**
 * Progressive disclosure, two doors deep.
 *
 * Door one is the handful of controls that change how a plate LOOKS. Door two is
 * the raw twelve-parameter Jenson schema that changes how the organism BEHAVES.
 * The second door is genuinely available rather than hidden — the user most
 * likely to love this tool is the one who goes looking for it — but it is not on
 * the surface, because nothing there is legible until you have watched the thing
 * run for a while.
 */
export function Params({
  values, onChange, tau, onTau,
}: {
  values: FlatParams;
  onChange: (k: keyof FlatParams, v: number) => void;
  tau: number;
  onTau: (v: number) => void;
}) {
  const [raw, setRaw] = useState(false);

  const curve = (k: keyof FlatParams, label: string, unit: 'deg' | 'num') => (
    <div className="row" key={k as string}>
      <Scrub
        label={label}
        value={unit === 'deg' ? values[k] * DEG : values[k]}
        min={unit === 'deg' ? -90 : -20}
        max={unit === 'deg' ? 120 : 30}
        step={unit === 'deg' ? 0.5 : 0.05}
        onChange={(v) => onChange(k, unit === 'deg' ? v / DEG : v)}
      />
    </div>
  );

  return (
    <div className="params">
      <div className="group">
        <Scrub label="exposure" value={values.exposure} {...LIMITS.exposure}
               onChange={v => onChange('exposure', v)} />
        <Scrub label="contrast" value={values.contrast} {...LIMITS.contrast}
               onChange={v => onChange('contrast', v)} />
        <Scrub label="colour clumping" value={values.colorSharpen} {...LIMITS.colorSharpen}
               onChange={v => onChange('colorSharpen', v)} />
      </div>

      <div className="group">
        <Scrub label="deposit" value={values.deposit} {...LIMITS.deposit}
               onChange={v => onChange('deposit', v)} />
        <Scrub label="decay" value={values.decay} {...LIMITS.decay}
               onChange={v => onChange('decay', v)} />
        <Scrub label="role affinity" value={values.affinity} {...LIMITS.affinity}
               onChange={v => onChange('affinity', v)} />
      </div>

      <div className="group">
        <Scrub
          label="response τ"
          value={tau} min={0.005} max={0.6} step={0.005} curve={2}
          onChange={onTau}
          format={v => `${(v * 1000).toFixed(0)}ms`}
        />
        <p className="note">
          How long a parameter change takes to reach the field. Low feels like a
          switch, high feels like weight.
        </p>
      </div>

      <button className="door" onClick={() => setRaw(r => !r)} aria-expanded={raw}>
        {raw ? '− behaviour' : '+ behaviour'}
      </button>

      {raw && (
        <div className="group raw">
          <p className="note">
            Jenson form: value = p1 + p2·x<sup>p3</sup>, with x the local trail
            intensity. p2 = 0 gives fixed behaviour; non-zero lets the environment
            drive the agent.
          </p>
          <div className="grid">
            <span className="head">sensor dist</span>
            {curve('sd0', 'p1', 'num')}{curve('sd1', 'p2', 'num')}{curve('sd2', 'p3', 'num')}
            <span className="head">sensor angle</span>
            {curve('sa0', 'p1', 'deg')}{curve('sa1', 'p2', 'deg')}{curve('sa2', 'p3', 'num')}
            <span className="head">rotation</span>
            {curve('ra0', 'p1', 'deg')}{curve('ra1', 'p2', 'deg')}{curve('ra2', 'p3', 'num')}
            <span className="head">move dist</span>
            {curve('md0', 'p1', 'num')}{curve('md1', 'p2', 'num')}{curve('md2', 'p3', 'num')}
          </div>
        </div>
      )}
    </div>
  );
}
