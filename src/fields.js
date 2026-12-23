// Field dictionary: every profile field the extension knows, and the many ways
// forms ask for it. Add your own synonyms to `re` if a site uses odd wording.
//   key   – profile key
//   label – shown in the profile editor
//   group – section in the profile editor
//   ac    – HTML autocomplete tokens that mean this field
//   re    – regexes tested against normalized label text (lowercase, no punctuation)
//   not   – if any of these match, this field is NOT a match
//   sensitive – never auto-filled; you are always asked
//   long  – shown as a textarea in the profile editor
(function (g) {
  const FIELDS = [
    // ---------- Personal ----------
    { key: 'first_name', label: 'First name', group: 'Personal', ac: ['given-name'],
      re: [/\bfirst ?name\b/, /\bgiven name\b/, /\bforename\b/, /\bfname\b/] },
    { key: 'middle_name', label: 'Middle name', group: 'Personal', ac: ['additional-name'],
      re: [/\bmiddle ?name\b/, /\bmiddle initial\b/] },
    { key: 'last_name', label: 'Last name', group: 'Personal', ac: ['family-name'],
      re: [/\blast ?name\b/, /\bsur ?name\b/, /\bfamily name\b/, /\blname\b/] },
    { key: 'full_name', label: 'Full name (auto from first + last if empty)', group: 'Personal', ac: ['name'],
      re: [/\bfull ?name\b/, /\byour name\b/, /\b(candidate|applicant)s? name\b/, /^name$/, /^name of (the )?(candidate|applicant)\b/, /\bname as per\b/, /^legal name$/],
      not: [/\b(company|employer|organi[sz]ation|college|university|school|institut\w*|project|file|user ?name|degree|course|referr?\w*|reference|manager|father|mother|spouse|guardian|emergency)\b/] },
    { key: 'preferred_name', label: 'Preferred name', group: 'Personal',
      re: [/\bpreferred (first )?name\b/, /\bnick ?name\b/] },
    { key: 'email', label: 'Email', group: 'Personal', ac: ['email'],
      re: [/\be ?mail\b/, /\bmail id\b/] },
    { key: 'phone', label: 'Phone / mobile', group: 'Personal', ac: ['tel', 'tel-national'],
      re: [/\bphone\b/, /\bmobile\b/, /\bcontact (no|number)\b/, /\bcell\b/, /\bwhats ?app\b/, /\btelephone\b/, /\bph no\b/],
      not: [/\bcountry code\b/, /\bextension\b/] },
    { key: 'phone_country_code', label: 'Phone country code (e.g. +91)', group: 'Personal', ac: ['tel-country-code'],
      re: [/\b(phone |dial(l)?ing |country )code\b/, /\bisd code\b/] },
    { key: 'date_of_birth', label: 'Date of birth (YYYY-MM-DD)', group: 'Personal', ac: ['bday'], sensitive: true,
      re: [/\bdate of birth\b/, /\bdob\b/, /\bbirth ?date\b/] },
    { key: 'gender', label: 'Gender', group: 'Personal', ac: ['sex'], sensitive: true,
      re: [/\bgender\b/, /^sex$/] },
    { key: 'nationality', label: 'Nationality / citizenship', group: 'Personal',
      re: [/\bnationality\b/, /\bcitizenship\b/] },

    // ---------- Address ----------
    { key: 'address_line1', label: 'Address line 1', group: 'Address', ac: ['address-line1', 'street-address'],
      re: [/\baddress line 1\b/, /\bstreet( address)?\b/, /^(current |permanent |home |postal |residential )?address$/, /\baddress 1\b/],
      not: [/\be ?mail\b/, /\bip address\b/, /\bweb\b/] },
    { key: 'address_line2', label: 'Address line 2', group: 'Address', ac: ['address-line2'],
      re: [/\baddress line 2\b/, /\baddress 2\b/, /\bapartment\b/, /\bsuite\b/] },
    { key: 'city', label: 'City', group: 'Address', ac: ['address-level2'],
      re: [/\bcity\b/, /\btown\b/, /^(current )?location$/, /\bcurrent location\b/, /\bcity of residence\b/],
      not: [/\bpreferred\b/, /\bdesired\b/, /\bwilling\b/] },
    { key: 'state', label: 'State / province', group: 'Address', ac: ['address-level1'],
      re: [/^state$/, /\bstate( or)? province\b/, /\bprovince\b/, /^(state|region)( of residence)?$/] },
    { key: 'postal_code', label: 'Postal / ZIP / PIN code', group: 'Address', ac: ['postal-code'],
      re: [/\b(zip|postal|post|pin) ?code\b/, /^zip$/, /\bpincode\b/] },
    { key: 'country', label: 'Country', group: 'Address', ac: ['country', 'country-name'],
      re: [/\bcountry\b/, /\bcountry of residence\b/],
      not: [/\bcode\b/, /\bcitizen/] },

    // ---------- Links ----------
    { key: 'linkedin', label: 'LinkedIn URL', group: 'Links',
      re: [/\blinked ?in\b/] },
    { key: 'github', label: 'GitHub URL', group: 'Links',
      re: [/\bgit ?hub\b/] },
    { key: 'portfolio', label: 'Portfolio / personal website', group: 'Links', ac: ['url'],
      re: [/\bportfolio\b/, /\bpersonal (website|site|url)\b/, /^website$/, /\bwebsite url\b/, /\bblog\b/],
      not: [/\bcompany\b/, /\blinked ?in\b/, /\bgit ?hub\b/] },

    // ---------- Work ----------
    { key: 'current_company', label: 'Current company', group: 'Work', ac: ['organization'],
      re: [/\bcurrent (company|employer|organi[sz]ation)\b/, /\b(present|latest|most recent) (company|employer)\b/, /^(company|employer)( name)?$/, /\bcurrent (company|employer) name\b/],
      not: [/\breferr?\w*\b/, /\bprevious\b/] },
    { key: 'current_title', label: 'Current job title', group: 'Work', ac: ['organization-title'],
      re: [/\bcurrent (job )?(title|designation|role|position)\b/, /^(job )?title$/, /^designation$/, /\bjob title\b/] },
    { key: 'total_experience', label: 'Total experience (years)', group: 'Work',
      re: [/\b(total|overall) (work |professional )?experience\b/, /\byears of (total |professional |work )?experience\b/, /\bexperience (in years|\(years\)|years)\b/, /^experience$/, /\bhow many years\b.*\bexperience\b/],
      not: [/\brelevant\b/, /\bin (java|python|react|sql)\b/] },
    { key: 'relevant_experience', label: 'Relevant experience (years)', group: 'Work',
      re: [/\brelevant (work )?experience\b/] },
    { key: 'notice_period', label: 'Notice period (e.g. 30 days / Immediate)', group: 'Work',
      re: [/\bnotice period\b/, /\bwhen can you (start|join)\b/, /\bearliest (possible )?(start|joining) date\b/, /\bavailability to (join|start)\b/, /\bjoining time\b/] },
    { key: 'current_ctc', label: 'Current CTC / salary', group: 'Work',
      re: [/\bcurrent (ctc|salary|compensation|package|annual salary)\b/, /\bcctc\b/] },
    { key: 'expected_ctc', label: 'Expected CTC / salary', group: 'Work',
      re: [/\bexpected (ctc|salary|compensation|package|annual salary)\b/, /\bectc\b/, /\bsalary expectations?\b/, /\bdesired (salary|compensation)\b/] },
    { key: 'work_authorization', label: 'Authorized to work? (Yes/No)', group: 'Work',
      re: [/\b(authori[sz]ed|eligible|legally (able|allowed|permitted)) to work\b/, /\bwork (authori[sz]ation|permit)\b/, /\bright to work\b/] },
    { key: 'sponsorship', label: 'Need visa sponsorship? (Yes/No)', group: 'Work',
      re: [/\bsponsorship\b/, /\brequire\w* (a )?visa\b/] },
    { key: 'relocate', label: 'Willing to relocate? (Yes/No)', group: 'Work',
      re: [/\brelocat\w*\b/] },
    { key: 'preferred_location', label: 'Preferred work location', group: 'Work',
      re: [/\bpreferred (work |job )?location\b/, /\bdesired location\b/] },
    { key: 'skills', label: 'Key skills (comma separated)', group: 'Work', long: true,
      re: [/^(key |technical |primary )?skills?( set)?$/, /\bkey skills\b/, /\btechnical skills\b/] },

    // ---------- Education ----------
    { key: 'highest_degree', label: 'Highest degree (e.g. B.Tech)', group: 'Education',
      re: [/\bhighest (degree|qualification|education)\b/, /^(degree|qualification)$/, /\beducation(al)? (level|qualification)\b/] },
    { key: 'major', label: 'Major / specialization', group: 'Education',
      re: [/\bmajor\b/, /\bspeciali[sz]ation\b/, /\bfield of study\b/, /^(branch|stream|discipline)$/] },
    { key: 'university', label: 'University / college', group: 'Education',
      re: [/\buniversity\b/, /\bcollege( name)?\b/, /\binstitut(e|ion)( name)?\b/, /^school$/] },
    { key: 'graduation_year', label: 'Graduation year', group: 'Education',
      re: [/\b(graduation|passing|pass ?out|completion) (year|date)\b/, /\byear of (graduation|passing|completion)\b/] },
    { key: 'gpa', label: 'GPA / CGPA / %', group: 'Education',
      re: [/\b(c?gpa|cpi)\b/, /^(percentage|grade|marks)$/, /\baggregate\b/] },

    // ---------- Other ----------
    { key: 'referral_source', label: 'How did you hear about us?', group: 'Other',
      re: [/\bhow did you (hear|find|learn|come to know)\b/, /^source$/, /\bwhere did you (hear|find)\b/] },
    { key: 'cover_letter', label: 'Short cover letter / summary', group: 'Other', long: true,
      re: [/\bcover letter\b/, /\b(professional )?summary\b/, /\babout (yourself|you)\b/, /\btell us about yourself\b/] },
  ];

  // Words that mean "this field is about SOMEONE ELSE", so don't put your data there.
  const OTHER_PERSON = /\b(reference|referee|referr?er|referred by|referr?al name|emergency|manager|supervisor|spouse|father|mother|parent|guardian|recruiter|hiring manager|nominee)\b/;

  // Never learn or fill these.
  const SECRET = /\b(password|passcode|otp|one time|captcha|cvv|cvc|card number|credit card|security code|ssn|social security|aadhaa?r|pan (no|number)|passport (no|number)|bank account|ifsc|pin$)\b/;

  g.AF_FIELDS = FIELDS;
  g.AF_OTHER_PERSON = OTHER_PERSON;
  g.AF_SECRET = SECRET;
})(globalThis);
