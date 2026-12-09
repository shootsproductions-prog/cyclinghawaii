// Common fit ranges. These are starting points used by fitters, not laws:
// flexibility, injury history and comfort always win over a number.
// Angles are interior joint angles in degrees (180 = straight limb).
// "amber" is how far outside the green range a value can be before it turns red.

export const METRICS = {
  kneeExt:   { label: 'Knee extension (bottom)', unit: '°', view: 'side', stat: 'max',
               help: 'Most open knee angle in each stroke, near bottom dead centre. Mainly set by saddle height.' },
  kneeFlex:  { label: 'Knee flexion (top)', unit: '°', view: 'side', stat: 'min',
               help: 'Most closed knee angle, near top dead centre. Set by saddle height, crank length and setback.' },
  hipMin:    { label: 'Hip angle (closed)', unit: '°', view: 'side', stat: 'min',
               help: 'Shoulder–hip–knee angle at its most closed, near the top of the stroke. Too closed can pinch the hip and cost power.' },
  torso:     { label: 'Torso angle', unit: '°', view: 'side', stat: 'avg',
               help: 'Hip-to-shoulder line measured from horizontal. Lower is more aero, higher is more upright.' },
  shoulder:  { label: 'Shoulder angle', unit: '°', view: 'side', stat: 'avg',
               help: 'Hip–shoulder–elbow angle. Tells you about reach to the bars.' },
  elbow:     { label: 'Elbow angle', unit: '°', view: 'side', stat: 'avg',
               help: 'Shoulder–elbow–wrist angle. A slight bend absorbs road buzz; locked arms usually mean too much reach.' },
  ankleRange:{ label: 'Ankle range (ankling)', unit: '°', view: 'side', stat: 'range',
               help: 'How much the ankle angle (knee–ankle–toe) changes over a stroke.' },
  kops:      { label: 'Knee over pedal (3 o\'clock)', unit: 'mm', view: 'side', stat: 'avg',
               help: 'Front of knee relative to the pedal spindle with the crank forward and level. + = knee ahead of spindle. A classic starting point, not a rule.' },
  kneeDrift: { label: 'Knee lateral travel', unit: 'mm', view: 'front', stat: 'range',
               help: 'Side-to-side movement of the knee over one stroke, seen from the front.' },
  kneeTrack: { label: 'Knee vs foot line', unit: 'mm', view: 'front', stat: 'avg',
               help: 'Average knee position compared with the hip-to-foot line. + = knee outside the line, − = knee inside (towards the top tube).' },
  hipRock:   { label: 'Hip rocking', unit: '°', view: 'front', stat: 'range',
               help: 'How much the pelvis tilts side to side over a stroke. Rocking usually means the saddle is high.' },
};

export const PRESETS = {
  road: {
    name: 'Road',
    ranges: {
      kneeExt: [140, 150, 5], kneeFlex: [65, 80, 5], hipMin: [44, 58, 5],
      torso: [35, 50, 5], shoulder: [80, 95, 5], elbow: [150, 165, 7],
      ankleRange: [12, 30, 6], kops: [-15, 15, 15],
      kneeDrift: [0, 20, 10], kneeTrack: [-10, 20, 10], hipRock: [0, 3, 2],
    },
  },
  tt: {
    name: 'TT / Triathlon',
    ranges: {
      kneeExt: [140, 150, 5], kneeFlex: [65, 80, 5], hipMin: [38, 52, 5],
      torso: [10, 25, 5], shoulder: [80, 100, 6], elbow: [85, 110, 8],
      ankleRange: [12, 30, 6], kops: [0, 40, 15],
      kneeDrift: [0, 20, 10], kneeTrack: [-10, 20, 10], hipRock: [0, 3, 2],
    },
  },
  mtb: {
    name: 'MTB',
    ranges: {
      kneeExt: [138, 148, 5], kneeFlex: [65, 82, 5], hipMin: [50, 65, 5],
      torso: [40, 58, 6], shoulder: [75, 95, 6], elbow: [145, 165, 8],
      ankleRange: [12, 30, 6], kops: [-25, 10, 15],
      kneeDrift: [0, 22, 10], kneeTrack: [-10, 25, 10], hipRock: [0, 3, 2],
    },
  },
};

/** green | amber | red | none */
export function rate(metric, value, presetKey) {
  const r = PRESETS[presetKey]?.ranges[metric];
  if (!r || value == null || !isFinite(value)) return 'none';
  const [lo, hi, amber] = r;
  if (value >= lo && value <= hi) return 'green';
  if (value >= lo - amber && value <= hi + amber) return 'amber';
  return 'red';
}
