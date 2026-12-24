const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadExtensionModules() {
  const sandbox = {
    globalThis: null,
    Date,
    Set,
    Map,
    RegExp,
    Math,
    String,
    Number,
    Array,
    Object,
  };
  sandbox.globalThis = sandbox;
  const fieldsCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'fields.js'), 'utf8');
  const matcherCode = fs.readFileSync(path.join(__dirname, '..', 'src', 'matcher.js'), 'utf8');
  vm.runInNewContext(fieldsCode, sandbox, { filename: 'fields.js' });
  vm.runInNewContext(matcherCode, sandbox, { filename: 'matcher.js' });
  return sandbox;
}

const { AF, AF_SECRET } = loadExtensionModules();

test('AF.norm strips diacritics, splits camelCase, and drops filler markers', () => {
  assert.equal(AF.norm('firstName (Required)*'), 'first name');
  assert.equal(AF.norm('Résumé / CV'), 'resume cv');
});

test('AF.classify prioritizes autocomplete and email type', () => {
  const ac = AF.classify({ label: 'Given Name', context: '', aria: '', placeholder: '', nameId: '', autocomplete: 'given-name' }, 'text');
  assert.equal(ac.key, 'first_name');
  assert.equal(ac.source, 'autocomplete');

  const em = AF.classify({ label: 'Contact', context: '', aria: '', placeholder: '', nameId: '', autocomplete: '' }, 'email');
  assert.equal(em.key, 'email');
  assert.equal(em.source, 'type');
});

test('AF.classify blocks autofill when section context is Emergency Contact or Reference', () => {
  const emergency = AF.classify({
    label: 'Full Name',
    context: 'Emergency Contact Information',
    aria: '',
    placeholder: '',
    nameId: 'emergency_name',
    autocomplete: '',
  }, 'text');
  assert.equal(emergency, null);

  const refPhone = AF.classify({
    label: 'Phone Number',
    context: 'Reference 1',
    aria: '',
    placeholder: '',
    nameId: 'ref_phone',
    autocomplete: '',
  }, 'tel');
  assert.equal(refPhone, null);
});

test('total_experience excludes specific tech/tool experience questions', () => {
  const py = AF.classify({ label: 'Years of experience in Python', context: '', aria: '', placeholder: '', nameId: '', autocomplete: '' }, 'text');
  assert.notEqual(py?.key, 'total_experience');

  const k8s = AF.classify({ label: 'Hands-on experience with Kubernetes', context: '', aria: '', placeholder: '', nameId: '', autocomplete: '' }, 'text');
  assert.notEqual(k8s?.key, 'total_experience');

  const total = AF.classify({ label: 'Total years of work experience', context: '', aria: '', placeholder: '', nameId: '', autocomplete: '' }, 'text');
  assert.equal(total?.key, 'total_experience');
});

test('AF_SECRET catches sensitive identity/security fields', () => {
  assert.equal(AF_SECRET.test(AF.norm('Aadhaar Number')), true);
  assert.equal(AF_SECRET.test(AF.norm('One Time Password (OTP)')), true);
  assert.equal(AF_SECRET.test(AF.norm('PIN')), true);
  assert.equal(AF_SECRET.test(AF.norm('PIN Code')), false);
});

test('AF.matchRule prefers host-specific exact match and avoids short-question collisions', () => {
  const rules = [
    { sig: AF.signature('Why do you want to join us?'), host: null, value: 'Global answer' },
    { sig: AF.signature('Why do you want to join us?'), host: 'acme.com', value: 'Acme answer' },
    { sig: AF.signature('Are you in India?'), host: null, value: 'Yes' },
  ];

  const hostHit = AF.matchRule({ label: 'Why do you want to join us?', aria: '', placeholder: '', nameId: '' }, rules, 'acme.com');
  assert.equal(hostHit.rule.value, 'Acme answer');
  assert.equal(hostHit.confidence, 1.0);

  // Short 2-token question ("us" + "join" vs "when join") must NOT collide
  const whenJoin = AF.matchRule({ label: 'When can you join?', aria: '', placeholder: '', nameId: '' }, rules, 'acme.com');
  assert.equal(whenJoin, null);

  // Short different country question must NOT match "Are you in India?"
  const usLoc = AF.matchRule({ label: 'Are you in Germany?', aria: '', placeholder: '', nameId: '' }, rules, 'acme.com');
  assert.equal(usLoc, null);
});

test('AF.valueFor supports multi-entry experiences and educations without leaking entry 0', () => {
  const profile = {
    fields: { first_name: 'Vedant', last_name: 'Magarde', current_company: 'FallbackCo' },
    experiences: [
      { title: 'Senior Engineer', company: 'Alpha Corp', start_date: '2024-01', current: true },
      { title: 'Software Engineer', company: 'Beta Labs', start_date: '2022-01', end_date: '2023-12' },
    ],
    educations: [
      { degree: 'B.Tech', university: 'IIT Bombay', graduation_year: '2022' },
    ],
  };

  assert.equal(AF.valueFor('full_name', profile), 'Vedant Magarde');
  assert.equal(AF.valueFor('current_company', profile, 0), 'Alpha Corp');
  assert.equal(AF.valueFor('current_company', profile, 1), 'Beta Labs');
  assert.equal(AF.valueFor('exp_end_date', profile, 0), 'Present');
  assert.equal(AF.valueFor('current_company', profile, 2), '');
  assert.equal(AF.valueFor('university', profile, 0), 'IIT Bombay');
  assert.equal(AF.valueFor('university', profile, 1), '');
});

test('AF.detectEntryIndex parses repeating section numbers', () => {
  assert.equal(AF.detectEntryIndex({ context: 'Work Experience 2', nameId: '' }), 1);
  assert.equal(AF.detectEntryIndex({ context: 'Previous Employer', nameId: '' }), 1);
  assert.equal(AF.detectEntryIndex({ context: 'Work Experience 1', nameId: '' }), 0);
});

test('AF.renderTemplate expands profile and page metadata tokens', () => {
  const out = AF.renderTemplate(
    'Hi {{company}}, I am {{full_name}} applying for {{role}} on {{today}}.',
    { fields: { first_name: 'Asha', last_name: 'Rao' } },
    { company: 'Stripe', role: 'Backend Engineer' }
  );
  assert.match(out, /^Hi Stripe, I am Asha Rao applying for Backend Engineer on \d{4}-\d{2}-\d{2}\.$/);
});

test('AF.pickOption handles aliases, booleans, and AF.pickMultiOptions handles lists', () => {
  const countries = [
    { text: 'United States (+1)', value: 'US' },
    { text: 'IN', value: '+91' },
    { text: 'Germany', value: 'DE' },
  ];
  assert.equal(AF.pickOption(countries, 'India'), 1);

  const degrees = [
    { text: 'High School', value: 'hs' },
    { text: 'Bachelor of Technology', value: 'btech' },
    { text: 'Master of Science', value: 'ms' },
  ];
  assert.equal(AF.pickOption(degrees, 'B.Tech'), 1);

  const skills = [
    { text: 'Python', value: 'py' },
    { text: 'Go', value: 'go' },
    { text: 'TypeScript', value: 'ts' },
    { text: 'React', value: 'react' },
  ];
  assert.deepEqual(AF.pickMultiOptions(skills, 'TypeScript, React'), [2, 3]);
});
