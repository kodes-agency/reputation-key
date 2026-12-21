/*
 * Common words that open a review sentence with a capital: not names. Health
 * privacy mode treats any other capitalised first word of a review sentence as
 * a name ("Sarah was amazing"), so a reply that repeats it is refused.
 */
export const SENTENCE_OPENERS: ReadonlySet<string> = new Set(
  `
  the a an i we our my they their he she it its this that these those you your
  there here everyone everybody everything all each every both some any no not
  nothing none and but so also very really truly highly definitely absolutely
  always never just only even overall honestly finally then now today
  yesterday last first after before when while if although though since
  because as great good excellent amazing awesome wonderful fantastic
  outstanding best better perfect lovely nice kind friendly professional clean
  quick fast easy super terrible awful bad poor horrible rude worst
  disappointed disappointing happy glad pleased thank thanks thankful grateful
  love loved like liked would can could should recommend recommended
  highly five one two three four staff team office front reception
  receptionist doctor nurse service experience appointment appointments visit
  wait waiting scheduling parking billing insurance clinic practice dental
  dentist hygienist care treatment what how who why where yes wow ok okay
  please hi hello dear went came got had have has was were is are been being
  went go going did do does done made make took take gave give found find
  felt feel feeling called call booked book scheduled schedule check checked
  checking again still sure well much many more most such same other another
  most again extremely incredibly beautiful comfortable welcoming warm helpful
  knowledgeable thorough caring gentle patient efficient prompt punctual
  courteous polite respectful attentive informative reasonable affordable
  expensive pricey cheap free fair long short slow quiet loud busy small big
  large new old entire whole place location area building room rooms
  waiting front desk check-in checkin checkout
  `
    .split(/\s+/u)
    .filter(Boolean),
)
