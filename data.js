/* ============================================================
   Bighorn Scheduler — data & configuration
   Built for Kristie Williams, Bighorn Pediatric Dentistry
   "Happy Children, Healthy Smiles"
   ============================================================ */
var BPS = (typeof window !== 'undefined')
  ? (window.BPS = window.BPS || {})
  : (global.BPS = global.BPS || {});

BPS.OFFICES = {
  BPD: { id: 'BPD', name: 'Bighorn Pediatric Dentistry', city: 'Sheridan',  short: 'BPD', color: '#8A5A3B' },
  GPD: { id: 'GPD', name: 'Gillette Pediatric Dentistry', city: 'Gillette', short: 'GPD', color: '#3E7C7B' },
  SSC: { id: 'SSC', name: 'Sheridan Surgical Center',     city: 'Sheridan', short: 'SSC', color: '#7B5EA7' }
};

BPS.DOCTORS = [
  { id: 'bailey', name: 'Dr. Bailey', color: '#C1683C', text: '#fff' },
  { id: 'sam',    name: 'Dr. Sam',    color: '#2E8B8B', text: '#fff' },
  { id: 'landon', name: 'Dr. Landon', color: '#D9A032', text: '#3d2b12' },
  { id: 'cal',    name: 'Dr. Cal',    color: '#7B5EA7', text: '#fff' }
];

// Used only when the "Dr. Cal is Dr. Ledingham" toggle is OFF
BPS.LEDINGHAM = { id: 'ledingham', name: 'Dr. Ledingham', color: '#5B7FBF', text: '#fff' };

BPS.DEFAULT_CONFIG = {
  pin: '1111',

  /* ---- Verify with Kristie during onboarding ---- */
  calIsLedingham: true,        // Are "Dr. Cal" and "Dr. Ledingham" the same person?
  maxDoublesPerWeekAll: 4,     // "Never 5 double-doctor days in one week" -> max 4
  baileyMainOffice: 'BPD',     // Sheridan is Dr. Bailey's (and BPD's) main office
  samWeekOffice: 'GPD',        // Where Dr. Sam spends his monthly week
  calWeekOffice: 'GPD',        // Where Dr. Cal spends his monthly week

  /* ---- Rule variables (adjustable) ---- */
  maxDoublesPerWeekGPD: 2,     // No more than 2 double-doctor days per week in Gillette
  allowDoublesBPD: false,      // No double-doctor days in Sheridan
  baileyBpdTarget: 10,         // Dr. Bailey ~10 days at BPD
  baileyGpdTarget: 5,          // Dr. Bailey 5 days at GPD (weeks 2 & 4)
  landonGpdTarget: 15,         // Dr. Landon 15 days at GPD
  landonBpdDays: 4,            // Dr. Landon 4 days at BPD (as 2 consecutive pairs)
  landonSscDays: 1,            // Dr. Landon 1 SSC day
  landonIvPerMonth: 1,         // Dr. Landon needs 1 IV day per month
  ivDaysPerWeek: 3,            // 3-day IV sedation weeks
  ivQuarterMonths: [3, 6, 9, 12], // Months when Bailey does his full GPD IV week
  ivOverride: 'auto',          // 'auto' alternates BPD/GPD by month; or force 'BPD'/'GPD'
  baileyThanksgivingYears: 'even', // Every other year: extra-long Thanksgiving break
  limitBaileyFridaysBPD: true, // Limit Fridays at BPD; a weekday off should be a Friday (per Amanda)

  /* ---- Fun / app settings ---- */
  showTips: true,              // Hover tooltips throughout the app
  aiEndpoint: '',              // Private AI rule-helper endpoint (Dalton sets this up)
  hoursBaseline: 8,            // "It used to take me __ hours to make a schedule"
  workHoursPerDay: 8,          // 8am–5pm with lunch
  wishlistEmail: 'daltongoodyear@wyostays.com'
};

/* Items Kristie should confirm the first time she uses the app */
BPS.VERIFY_FLAGS = [
  { key: 'calIsLedingham',   label: 'Dr. Cal and Dr. Ledingham are the same person', hint: 'The notes mention both names. If they are two different doctors, switch this off and Dr. Ledingham appears separately (SSC Wednesdays + his vacations).' },
  { key: 'maxDoublesPerWeekAll', label: '"No 5 double-doctor days per week" means at most 4 per week', hint: 'If the rule means something different, change the number here.' },
  { key: 'baileyMainOffice', label: 'BPD = Sheridan (Dr. Bailey’s main office), GPD = Gillette', hint: 'Swap if this is backwards.' },
  { key: 'samWeekOffice',    label: 'Dr. Sam’s monthly week is worked in Gillette (GPD)', hint: 'Change the office if he works his week elsewhere.' },
  { key: 'calWeekOffice',    label: 'Dr. Cal’s monthly week is worked in Gillette (GPD)', hint: 'Change the office if he works his week elsewhere.' }
];

/* Human-readable rule cards shown on the Rules page */
BPS.RULE_CARDS = [
  { who: 'Dr. Sam', rules: [
    'Works the 1st full week of every month',
    'Off the week of July 4th every year (plus additional as requested)',
    '2 IV sedation days during Gillette IV weeks',
    'Must end the year with the same number of IV days as Dr. Bailey'
  ]},
  { who: 'Dr. Cal', rules: [
    'Works the 3rd full week of every month',
    'One SSC Wednesday per month, one week apart from Dr. Bailey’s (as Dr. Ledingham)',
    'Vacation: Feb 1–5, 2027'
  ]},
  { who: 'Dr. Landon', rules: [
    '15 days at Gillette (GPD) per month',
    '4 days at Sheridan (BPD) — always as 2 back-to-back pairs to save travel',
    '1 Sheridan Surgical Center day per month',
    '1 IV sedation day every month'
  ]},
  { who: 'Dr. Bailey', rules: [
    'About 10 days at Sheridan (BPD) per month',
    '5 days at Gillette (GPD), split between weeks 2 and 4',
    'In Sheridan every 1st & 3rd Wednesday (church meetings)',
    'One SSC Wednesday per month',
    'One full 3-day IV week per quarter at Gillette',
    'Vacations: no Fridays in Oct/Nov (+1–2 Mondays), week of July 4th, extra-long Thanksgiving every other year',
    'A weekday off should be a Friday — not a Monday or Wednesday (per Amanda)'
  ]},
  { who: 'Both offices', rules: [
    'Never 5 double-doctor days in one week',
    'No more than 2 double-doctor days per week in Gillette',
    'No double-doctor days in Sheridan at all',
    'Keep double-doctor days as rare as possible',
    'IV sedation weeks alternate between Sheridan and Gillette',
    'Office closed on major holidays',
    'AAPD Conference: Thursday–Saturday before Memorial Day',
    'First day of school = late start (SCSD #1, SCSD #2, CCSD #1)'
  ]}
];

/* Team roles — Kristie can add her own in the Team tab */
BPS.DEFAULT_ROLES = ['Doctor', 'Dental Hygienist', 'Dental Assistant', 'Front Office', 'Office Manager', 'Sterilization Tech', 'Other'];

/* Scrub-day colors */
BPS.SCRUB_COLORS = [
  { name: 'Teal',      hex: '#2E8B8B' },
  { name: 'Navy',      hex: '#2C4770' },
  { name: 'Wine',      hex: '#8E3B52' },
  { name: 'Hunter Green', hex: '#3E6B4F' },
  { name: 'Charcoal',  hex: '#4A4A4A' },
  { name: 'Caribbean Blue', hex: '#2AA8C4' },
  { name: 'Lavender',  hex: '#9B85C4' },
  { name: 'Bighorn Rust', hex: '#C1683C' },
  { name: 'Sunshine',  hex: '#D9A032' },
  { name: 'Pink',      hex: '#D97BA6' }
];

/* Swatches for new team members */
BPS.PEOPLE_COLORS = ['#C1683C', '#2E8B8B', '#D9A032', '#7B5EA7', '#5B7FBF', '#3E6B4F', '#8E3B52', '#2AA8C4', '#D97BA6', '#6B584A', '#B03A66', '#4A4A4A'];

/* SHMILY collectibles — a gift from Ali 💛 */
BPS.SHMILY_EGGS = [
  { id: 'ram',      hint: 'The rhino up top likes a good scratch behind the horn. Three pats ought to do it.' },
  { id: 'day14',    hint: 'Valentine’s isn’t the only month with love on the 14th. Peek at the corner of every 14th day.' },
  { id: 'tutorial', hint: 'Finish the tour — there’s something waiting at the end.' },
  { id: 'settings', hint: 'Scroll all the way to the bottom of Settings. Past the boring stuff.' },
  { id: 'audit',    hint: 'Even the audit log has a soft side. Check its final entry.' },
  { id: 'gen5',     hint: 'Make five schedules and watch what floats by.' },
  { id: 'jar',      hint: 'Once you’ve found three, try lifting the lid of the jar itself.' }
];
