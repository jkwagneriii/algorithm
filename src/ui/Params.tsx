import { memo, useState } from 'react';
import { Scrub } from './Scrub';
import { SeedField } from './SeedField';
import { F_RANGE } from '../session';
import {
  LIMITS, CURVE_BASE, CURVE_IS_ANGLE, CURVE_LABEL, EXP_LIMIT, p2Range,
  type CurveKey, type FlatParams,
} from '../sim/species';

const DEG = 180 / Math.PI;

/**
 * Progressive disclosure, three tiers.
 *
 * Tier 1 is not in here at all — it is the species and palette tray, on the
 * canvas, visible on load.
 *
 * Tier 2 is this panel's open face: parameters that alter the character of a
 * plate. Everything here is a thing you can see happen.
 *
 * Tier 3 is behind the two doors. `+ behaviour` is the raw twelve-parameter
 * Jenson schema that governs how the organism moves; `+ system` is the
 * coefficients and determinism controls — response frequency and the seed.
 * Neither is hidden, exactly: the user most likely to love this tool is the one
 * who goes looking. But a damping coefficient and a PRNG seed are not what a
 * first-time user should have to have an opinion about, and until you have
 * watched the field run for a while none of it is legible anyway.
 *
 * Every control is bounded by LIMITS. Those are not taste limits: outside them
 * the field either dies or saturates, and in the case of the p3 exponents it
 * goes to NaN and never comes back. An unbounded control on a live simulation is
 * a control with no undo.
 */
export const Params = memo(function Params({
  values, onChange, f, onF, reach, onReach, seed, onSeed, speciesName, onRevert,
}: {
  values: FlatParams;
  onChange: (k: keyof FlatParams, v: number) => void;
  f: number;
  onF: (v: number) => void;
  reach: number;
  onReach: (v: number) => void;
  seed: string;
  onSeed: (s: string) => void;
  speciesName: string;
  onRevert: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const [system, setSystem] = useState(false);

  /** One slot of one Jenson curve. p1 and p2 share the family's unit and window;
   *  p3 is an exponent and has its own. */
  const slot = (fam: CurveKey, n: 0 | 1 | 2) => {
    const key = `${fam}${n}` as keyof FlatParams;
    const angle = CURVE_IS_ANGLE[fam];
    const base = CURVE_BASE[fam];

    if (n === 2) {
      return (
        <Scrub key={key} label="p3" value={values[key]} {...EXP_LIMIT}
               onChange={v => onChange(key, v)} />
      );
    }

    // p2 is an offset from p1, so its window slides with p1 to keep p1 + p2
    // inside the same bounds the effective value has to respect.
    const lim = n === 0 ? base : p2Range(base, values[`${fam}0` as keyof FlatParams] * (angle ? DEG : 1));
    return (
      <Scrub
        key={key}
        label={n === 0 ? 'p1' : 'p2'}
        value={angle ? values[key] * DEG : values[key]}
        min={lim.min} max={lim.max} step={lim.step}
        onChange={v => onChange(key, angle ? v / DEG : v)}
      />
    );
  };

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
        <Scrub label="colour decay" value={values.colorDecay} {...LIMITS.colorDecay}
               onChange={v => onChange('colorDecay', v)} />
        <Scrub label="role affinity" value={values.affinity} {...LIMITS.affinity}
               onChange={v => onChange('affinity', v)} />
      </div>

      <div className="group">
        <Scrub
          label="respawn" value={values.respawn} {...LIMITS.respawn}
          onChange={v => onChange('respawn', v)}
          format={v => `${(v * 1000).toFixed(2)}‰`}
        />
        <p className="note">
          How often an agent gives up and starts somewhere new. At zero the colony
          eventually collapses into a few saturated channels; this is what keeps a
          supply of agents exploring empty space.
        </p>
      </div>

      <div className="group">
        <Scrub
          label="steer reach" value={reach} min={0.03} max={0.5} step={0.005}
          onChange={onReach}
          format={v => `${(v * 100).toFixed(0)}%`}
        />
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
            {(Object.keys(CURVE_BASE) as CurveKey[]).map(fam => (
              <div className="curve" key={fam}>
                <span className="head">{CURVE_LABEL[fam]}</span>
                {slot(fam, 0)}{slot(fam, 1)}{slot(fam, 2)}
              </div>
            ))}
          </div>
          <button className="door revert" onClick={onRevert}>
            revert to {speciesName}
          </button>
        </div>
      )}

      <button className="door" onClick={() => setSystem(s => !s)} aria-expanded={system}>
        {system ? '− system' : '+ system'}
      </button>

      {system && (
        <div className="group raw">
          <Scrub
            label="response" value={f} min={F_RANGE.min} max={F_RANGE.max} step={0.1}
            curve={2}
            onChange={onF}
            format={v => `${v.toFixed(1)} Hz`}
          />
          <p className="note">
            How quickly a parameter change reaches the field. High feels like a
            switch, low feels like weight. Damping is held at critical here —
            a parameter that overshot its target would leave the range the
            simulation is stable in.
          </p>
          <SeedField seed={seed} onSeed={onSeed} />
          <p className="note">
            The seed fixes every random choice. The same seed and the same
            parameters reproduce this field exactly.
          </p>
        </div>
      )}
    </div>
  );
});
