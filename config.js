// Supabase project connection — this is the SAME backend the Student Digs
// employee app uses ("garden labour" project). The anon key is safe to ship
// client-side: every table is behind row-level security, and only a signed-in
// user with profiles.role = 'admin' can read/write through these policies.
export const SUPABASE_URL = 'https://wkzoxlrqcqywxgnbolzr.supabase.co';
export const SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Indrem94bHJxY3F5d3hnbmJvbHpyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1NjMyMzcsImV4cCI6MjEwMDEzOTIzN30.eGL5el_DQxG0k4EPqBHgAHPOfIiGOSOjq074zEMA74c';

// Fixed money split rules. Flat rates, not per-student/per-city: every
// employee is paid £14/hr and every homeowner is billed £16/hr, full stop.
// (Green waste is the one variable add-on — client +£10 / employee +£8 —
// and that lives in business_settings since it's already a DB-editable rule.)
export const EMPLOYEE_PAY_RATE = 14;
export const CLIENT_CHARGE_RATE = 16;

// The right-hand "To chase" panel only lists homeowners handed to these
// students (by employee id, so it still works if a name is edited).
// Currently just Joe Hammond. Add more ids to this list to include others,
// or empty it ([]) to show everyone again. The Handovers page itself still
// shows every handover.
export const CHASE_EMPLOYEE_IDS = ['eaf316d3-8412-4779-84d4-04fd4769655d']; // Joe Hammond

// Students left off the Connections tab (by employee id). Currently: Oli
// Charlton, Joe Randolph and the "Oli Brown (filler)" test account. Remove an
// id to show that student again.
export const CONNECTIONS_HIDDEN_EMPLOYEE_IDS = [
  '02b680c5-efe2-42de-a294-5042065fe732', // Oli Charlton
  '938a2176-2494-4b58-b1ab-d9c69e228856', // Joe Randolph
  '5351e07c-1a00-4ef3-9cbd-68cd5c4aa579', // Oli Brown (filler)
];
