// Built-in local fallback dictionary (240+ high-frequency English phrasal verbs,
// idioms, collocations, and short spoken expressions) used when Gemini API key is
// missing or temporarily throttled/unavailable.

const VERB_INFLECTIONS = {
  back: ['back', 'backs', 'backed', 'backing'],
  be: ['be', 'am', 'is', 'are', 'was', 'were', 'been', 'being'],
  blow: ['blow', 'blows', 'blew', 'blown', 'blowing'],
  break: ['break', 'breaks', 'broke', 'broken', 'breaking'],
  bring: ['bring', 'brings', 'brought', 'bringing'],
  burn: ['burn', 'burns', 'burned', 'burnt', 'burning'],
  call: ['call', 'calls', 'called', 'calling'],
  calm: ['calm', 'calms', 'calmed', 'calming'],
  carry: ['carry', 'carries', 'carried', 'carrying'],
  catch: ['catch', 'catches', 'caught', 'catching'],
  change: ['change', 'changes', 'changed', 'changing'],
  check: ['check', 'checks', 'checked', 'checking'],
  cheer: ['cheer', 'cheers', 'cheered', 'cheering'],
  chill: ['chill', 'chills', 'chilled', 'chilling'],
  clean: ['clean', 'cleans', 'cleaned', 'cleaning'],
  clear: ['clear', 'clears', 'cleared', 'clearing'],
  come: ['come', 'comes', 'came', 'coming'],
  count: ['count', 'counts', 'counted', 'counting'],
  cut: ['cut', 'cuts', 'cutting'],
  deal: ['deal', 'deals', 'dealt', 'dealing'],
  depend: ['depend', 'depends', 'depended', 'depending'],
  do: ['do', 'does', 'did', 'done', 'doing'],
  dress: ['dress', 'dresses', 'dressed', 'dressing'],
  drive: ['drive', 'drives', 'drove', 'driven', 'driving'],
  drop: ['drop', 'drops', 'dropped', 'dropping'],
  end: ['end', 'ends', 'ended', 'ending'],
  fall: ['fall', 'falls', 'fell', 'fallen', 'falling'],
  feel: ['feel', 'feels', 'felt', 'feeling'],
  figure: ['figure', 'figures', 'figured', 'figuring'],
  fill: ['fill', 'fills', 'filled', 'filling'],
  find: ['find', 'finds', 'found', 'finding'],
  freak: ['freak', 'freaks', 'freaked', 'freaking'],
  get: ['get', 'gets', 'got', 'gotten', 'getting'],
  give: ['give', 'gives', 'gave', 'given', 'giving'],
  go: ['go', 'goes', 'went', 'gone', 'going'],
  grow: ['grow', 'grows', 'grew', 'grown', 'growing'],
  hand: ['hand', 'hands', 'handed', 'handing'],
  hang: ['hang', 'hangs', 'hung', 'hanging'],
  have: ['have', 'has', 'had', 'having'],
  head: ['head', 'heads', 'headed', 'heading'],
  hit: ['hit', 'hits', 'hitting'],
  hold: ['hold', 'holds', 'held', 'holding'],
  keep: ['keep', 'keeps', 'kept', 'keeping'],
  kick: ['kick', 'kicks', 'kicked', 'kicking'],
  knock: ['knock', 'knocks', 'knocked', 'knocking'],
  lay: ['lay', 'lays', 'laid', 'laying'],
  leave: ['leave', 'leaves', 'left', 'leaving'],
  let: ['let', 'lets', 'letting'],
  live: ['live', 'lives', 'lived', 'living'],
  look: ['look', 'looks', 'looked', 'looking'],
  lose: ['lose', 'loses', 'lost', 'losing'],
  make: ['make', 'makes', 'made', 'making'],
  mess: ['mess', 'messes', 'messed', 'messing'],
  miss: ['miss', 'misses', 'missed', 'missing'],
  move: ['move', 'moves', 'moved', 'moving'],
  open: ['open', 'opens', 'opened', 'opening'],
  pass: ['pass', 'passes', 'passed', 'passing'],
  pay: ['pay', 'pays', 'paid', 'paying'],
  pick: ['pick', 'picks', 'picked', 'picking'],
  play: ['play', 'plays', 'played', 'playing'],
  point: ['point', 'points', 'pointed', 'pointing'],
  pull: ['pull', 'pulls', 'pulled', 'pulling'],
  put: ['put', 'puts', 'putting'],
  rely: ['rely', 'relies', 'relied', 'relying'],
  rip: ['rip', 'rips', 'ripped', 'ripping'],
  rule: ['rule', 'rules', 'ruled', 'ruling'],
  run: ['run', 'runs', 'ran', 'running'],
  screw: ['screw', 'screws', 'screwed', 'screwing'],
  see: ['see', 'sees', 'saw', 'seen', 'seeing'],
  set: ['set', 'sets', 'setting'],
  settle: ['settle', 'settles', 'settled', 'settling'],
  show: ['show', 'shows', 'showed', 'shown', 'showing'],
  shut: ['shut', 'shuts', 'shutting'],
  sign: ['sign', 'signs', 'signed', 'signing'],
  sit: ['sit', 'sits', 'sat', 'sitting'],
  slip: ['slip', 'slips', 'slipped', 'slipping'],
  slow: ['slow', 'slows', 'slowed', 'slowing'],
  sneak: ['sneak', 'sneaks', 'sneaked', 'snuck', 'sneaking'],
  sort: ['sort', 'sorts', 'sorted', 'sorting'],
  sound: ['sound', 'sounds', 'sounded', 'sounding'],
  speak: ['speak', 'speaks', 'spoke', 'spoken', 'speaking'],
  split: ['split', 'splits', 'splitting'],
  stand: ['stand', 'stands', 'stood', 'standing'],
  stay: ['stay', 'stays', 'stayed', 'staying'],
  step: ['step', 'steps', 'stepped', 'stepping'],
  stick: ['stick', 'sticks', 'stuck', 'sticking'],
  stop: ['stop', 'stops', 'stopped', 'stopping'],
  take: ['take', 'takes', 'took', 'taken', 'taking'],
  talk: ['talk', 'talks', 'talked', 'talking'],
  tear: ['tear', 'tears', 'tore', 'torn', 'tearing'],
  think: ['think', 'thinks', 'thought', 'thinking'],
  throw: ['throw', 'throws', 'threw', 'thrown', 'throwing'],
  track: ['track', 'tracks', 'tracked', 'tracking'],
  try: ['try', 'tries', 'tried', 'trying'],
  turn: ['turn', 'turns', 'turned', 'turning'],
  wake: ['wake', 'wakes', 'woke', 'woken', 'waking'],
  walk: ['walk', 'walks', 'walked', 'walking'],
  warm: ['warm', 'warms', 'warmed', 'warming'],
  watch: ['watch', 'watches', 'watched', 'watching'],
  wear: ['wear', 'wears', 'wore', 'worn', 'wearing'],
  wind: ['wind', 'winds', 'wound', 'winding'],
  wipe: ['wipe', 'wipes', 'wiped', 'wiping'],
  work: ['work', 'works', 'worked', 'working'],
  wrap: ['wrap', 'wraps', 'wrapped', 'wrapping'],
  write: ['write', 'writes', 'wrote', 'written', 'writing'],
  zone: ['zone', 'zones', 'zoned', 'zoning'],
};

// Format: [baseForm, meaningEn, separable?, subChunks?]
const RAW_ENTRIES = [
  // --- 3+ word phrasal verbs, idioms & collocations ---
  ['put up with', 'to tolerate or endure something unpleasant', false, ['put up', 'up with']],
  ['come up with', 'to think of an idea, plan, or excuse', false, ['come up']],
  ['get rid of', 'to throw away or eliminate something unwanted', false, ['rid of']],
  ['get away with', 'to escape punishment for wrongdoing', false, ['get away']],
  ['get out of', 'to avoid doing a duty or leave a place', false, ['get out']],
  ['get along with', 'to have a friendly relationship with someone', false, ['get along']],
  ['get back at', 'to take revenge on someone', false],
  ['get used to', 'to become accustomed to something', false, ['used to']],
  ['look forward to', 'to anticipate something with pleasure', false, ['look forward']],
  ['look down on', 'to view someone as inferior', false],
  ['look up to', 'to admire and respect someone', false],
  ['run out of', 'to exhaust the supply of something', false, ['run out']],
  ['keep up with', 'to stay at the same pace or stay informed', false, ['keep up']],
  ['catch up with', 'to reach the same point or talk after time apart', false, ['catch up']],
  ['make up for', 'to compensate for a mistake or loss', false, ['make up']],
  ['stand up for', 'to defend or support someone or a belief', false, ['stand up']],
  ['live up to', 'to meet high expectations or standards', false, ['live up']],
  ['miss out on', 'to fail to experience a good opportunity', false, ['miss out']],
  ['come down with', 'to begin suffering from an illness', false],
  ['take care of', 'to look after someone or handle a task', false, ['take care']],
  ['take advantage of', 'to use a situation or person for personal gain', false, ['advantage of']],
  ['make fun of', 'to tease or mock someone unkindly', false, ['fun of']],
  ['pay attention to', 'to watch, listen, or focus carefully on', false, ['pay attention']],
  ['keep an eye on', 'to watch carefully or look after', false, ['keep an eye']],
  ['have a crush on', 'to have romantic feelings for someone', false, ['a crush on']],
  ["make up one's mind", 'to reach a firm decision', false, ['make up']],
  ["change one's mind", 'to reverse an earlier decision or opinion', false],
  ["lose one's mind", 'to go crazy, panic, or become very upset', false],
  ["off the top of one's head", 'from memory without checking first', false],
  ['have a bad habit of', 'to repeatedly do something undesirable', false, ['bad habit']],
  ['give someone a pass', 'to excuse someone from blame or an obligation', false, ['a pass']],
  ['drive someone crazy', 'to irritate or excite someone intensely', false],
  ['cut someone some slack', 'to be less critical or strict with someone', false],
  ['talk out of', 'to persuade someone not to do something', true],

  // --- 2-word phrasal verbs (separable & inseparable) ---
  ['figure out', 'to understand or solve something after thinking', true, ['figure']],
  ['find out', 'to discover a fact or piece of information', true, ['find']],
  ['work out', 'to exercise; to succeed or solve a problem', true, ['work']],
  ['turn into', 'to transform or become something different', true, ['turn']],
  ['turn out', 'to happen or prove to be in the end', false, ['turn']],
  ['turn down', 'to reject an offer or lower the volume', true, ['turn']],
  ['turn up', 'to appear unexpectedly or raise the volume', true, ['turn']],
  ['turn around', 'to face the opposite way or improve a bad situation', true, ['turn']],
  ['show up', 'to arrive or appear at a place', false, ['show']],
  ['show off', 'to boast or display skills to impress others', true, ['show']],
  ['give up', 'to stop trying or quit a habit', true, ['give']],
  ['give in', 'to yield or surrender after resisting', false, ['give']],
  ['bring up', 'to mention a topic or raise a child', true, ['bring']],
  ['bring back', 'to return something or recall a memory', true],
  ['blow up', 'to explode or suddenly lose your temper', true, ['blow']],
  ['break down', 'to stop working or lose emotional control', true, ['break']],
  ['break up', 'to end a romantic relationship or disperse', false, ['break']],
  ['break in', 'to enter illegally or make something comfortable by use', true],
  ['break out', 'to escape or start suddenly (like a rash or fire)', false],
  ['burn out', 'to become exhausted from prolonged stress', false, ['burn']],
  ['back off', 'to retreat or stop pressuring someone', false],
  ['back up', 'to move backward or support someone', true],
  ['call off', 'to cancel a planned event or activity', true, ['call']],
  ['calm down', 'to stop feeling angry, nervous, or excited', true, ['calm']],
  ['carry on', 'to continue doing something', false, ['carry']],
  ['carry out', 'to execute or complete a task or plan', true],
  ['catch up', 'to reach the same level or share recent news', false, ['catch']],
  ['catch on', 'to understand finally or become popular', false],
  ['check out', 'to look closely at something or leave a hotel', true, ['check']],
  ['check in', 'to register arrival or report your status', false, ['check']],
  ['cheer up', 'to become happier or comfort someone', true, ['cheer']],
  ['chill out', 'to relax and calm down', false, ['chill']],
  ['clear up', 'to resolve confusion or become sunny', true, ['clear']],
  ['come across', 'to find by chance or give a certain impression', false, ['come']],
  ['come back', 'to return to a place or state', false, ['come']],
  ['come over', 'to visit someone at their home', false, ['come']],
  ['come around', "to change one's mind or regain consciousness", false],
  ['come on', 'used to encourage, urge, or express disbelief', false],
  ['count on', 'to rely on or trust someone', false, ['count']],
  ['cut off', 'to interrupt, disconnect, or block suddenly', true, ['cut']],
  ['cut back', 'to reduce spending or consumption', false],
  ['cut down', 'to reduce the amount or frequency of something', true, ['cut']],
  ['deal with', 'to handle or cope with a problem or person', false, ['deal']],
  ['dress up', 'to wear formal or fancy clothes', false, ['dress']],
  ['drop by', 'to visit briefly without an appointment', false],
  ['drop off', 'to deliver someone/something or fall asleep', true, ['drop']],
  ['drop out', 'to leave school or a competition before finishing', false],
  ['end up', 'to finally reach a state or place unexpectedly', false],
  ['wind up', 'to end up in a situation, or to finish something', false],
  ['fall apart', 'to break into pieces or collapse emotionally', false, ['fall']],
  ['fall for', 'to be tricked by or fall in love with', false, ['fall']],
  ['fall behind', 'to fail to keep pace with others or a schedule', false],
  ['fill out', 'to complete a form by writing information', true, ['fill']],
  ['fill in', 'to supply missing info or temporarily replace someone', true],
  ['freak out', 'to panic or become extremely agitated', true, ['freak']],
  ['get along', 'to have a friendly relationship with someone', false],
  ['get back', 'to return to a place or recover something', false],
  ['get over', 'to recover from an illness, shock, or heartbreak', false],
  ['get by', 'to manage to survive or cope with limited means', false],
  ['get into', 'to become interested in or involved with', false],
  ['get through', 'to survive a hard time or make contact by phone', false],
  ['go through', 'to experience something difficult or examine carefully', false],
  ['go over', 'to review or examine details again', false],
  ['go off', 'to explode, ring loudly, or suddenly get angry', false],
  ['go ahead', 'to proceed or give permission to start', false, ['ahead']],
  ['go on', 'to continue or happen', false],
  ['grow up', 'to mature into an adult or stop acting childish', false, ['grow']],
  ['hand in', 'to submit work or an assignment', true],
  ['hand over', 'to surrender or pass something to someone', true, ['hand']],
  ['hang out', 'to spend casual time relaxing with someone', false, ['hang']],
  ['hang on', 'to wait a moment or hold tightly', false, ['hang']],
  ['hang up', 'to end a phone call', true, ['hang']],
  ['head out', 'to leave a place to go somewhere', false, ['head']],
  ['hit on', 'to flirt with someone romantically', false],
  ['hold on', 'to wait briefly or grip tightly', false, ['hold']],
  ['hold back', 'to restrain emotions or hesitate to act', true, ['hold']],
  ['keep going', 'to continue without stopping despite difficulty', false],
  ['kick off', 'to begin an event or start a match', true],
  ['kick out', 'to force someone to leave a place', true, ['kick']],
  ['knock off', 'to stop doing something annoying or finish work', true],
  ['knock out', 'to make unconscious or amaze completely', true, ['knock']],
  ['lay off', 'to dismiss from a job or stop bothering someone', true],
  ['leave out', 'to omit or exclude someone or something', true, ['leave']],
  ['let down', 'to disappoint someone who expected more', true],
  ['let go', 'to release grip or stop holding onto past feelings', false],
  ['look after', 'to take care of someone or something', false, ['look']],
  ['look for', 'to search or try to find something', false, ['look']],
  ['look into', 'to investigate or research a matter', false, ['look']],
  ['look out', 'to be careful or watch for danger', false, ['look']],
  ['look up', 'to search for information or improve', true, ['look']],
  ['make up', 'to invent a story, reconcile, or compensate', true],
  ['make out', 'to manage to see/hear or kiss passionately', true],
  ['mess up', 'to make a mistake or ruin something', true, ['mess']],
  ['move on', 'to leave the past behind and progress', false, ['move']],
  ['open up', 'to share personal feelings honestly', false, ['open']],
  ['pass out', 'to faint or distribute items', true, ['pass']],
  ['pass away', 'to die (polite expression)', false],
  ['pay off', 'to yield good results or finish paying a debt', true, ['pay']],
  ['pay back', 'to repay money or get revenge', true, ['pay']],
  ['pick up', 'to collect someone, learn casually, or answer a call', true, ['pick']],
  ['pick on', 'to repeatedly tease or bully someone', false],
  ['play along', 'to pretend to agree or cooperate for now', false, ['play']],
  ['point out', 'to draw attention to a fact or detail', true, ['point']],
  ['pull off', 'to succeed in doing something difficult', true, ['pull']],
  ['pull over', 'to drive a vehicle to the side of the road and stop', true, ['pull']],
  ['put off', 'to postpone or discourage someone', true],
  ['put on', 'to wear clothing or pretend an attitude', true],
  ['put out', 'to extinguish a fire or inconvenience someone', true],
  ['put away', 'to store something neatly in its proper place', true],
  ['rip off', 'to cheat someone by overcharging or copying', true],
  ['rule out', 'to eliminate as a possibility', true, ['rule']],
  ['run into', 'to meet someone unexpectedly or encounter a problem', false, ['run']],
  ['screw up', 'to make a serious mistake or ruin something', true],
  ['set up', 'to arrange, install, or frame someone', true],
  ['settle down', 'to become calm or begin a stable life', false, ['settle']],
  ['shut down', 'to close permanently or stop operating', true],
  ['shut up', 'to stop talking (informal/rude)', false],
  ['sign up', 'to register or enroll for something', false, ['sign']],
  ['slip up', 'to make a small careless mistake', false, ['slip']],
  ['slow down', 'to reduce speed or become less hectic', true, ['slow']],
  ['sneak out', 'to leave quietly without being noticed', false, ['sneak']],
  ['sort out', 'to organize or resolve a messy problem', true, ['sort']],
  ['speak up', "to talk louder or express one's opinion openly", false, ['speak']],
  ['split up', 'to divide into groups or end a relationship', false, ['split']],
  ['stand out', 'to be noticeably different or impressive', false, ['stand']],
  ['stand by', 'to be ready to act or remain loyal', false, ['stand']],
  ['stay away', 'to avoid going near someone or something', false, ['stay']],
  ['step up', 'to take greater responsibility or increase effort', true, ['step']],
  ['stick around', 'to stay nearby and wait', false, ['stick']],
  ['stick to', 'to keep following a plan, rule, or topic', false, ['stick']],
  ['stop by', 'to make a brief casual visit', false, ['stop']],
  ['take after', 'to resemble a parent or relative', false],
  ['take off', 'to remove clothing, leave suddenly, or succeed fast', true],
  ['take on', 'to accept a challenge or responsibility', true],
  ['take out', 'to remove or go on a date with someone', true],
  ['take over', 'to assume control or responsibility', true],
  ['take back', 'to retract something said or return an item', true],
  ['talk into', 'to persuade someone to do something', true],
  ['tear apart', 'to destroy completely or cause deep distress', true],
  ['think over', 'to consider something carefully before deciding', true, ['think']],
  ['throw away', 'to discard as useless or waste an opportunity', true, ['throw']],
  ['throw up', 'to vomit', false],
  ['track down', 'to search thoroughly until you locate someone/something', true, ['track']],
  ['try on', 'to test clothing to see if it fits', true],
  ['try out', 'to test something or audition for a role', true, ['try']],
  ['wake up', 'to stop sleeping or become aware of reality', true, ['wake']],
  ['walk away', 'to leave a difficult situation or refuse involvement', false, ['walk']],
  ['walk out', 'to leave suddenly in protest or anger', false, ['walk']],
  ['warm up', 'to prepare before activity or become friendlier', true, ['warm']],
  ['watch out', 'to be alert for immediate danger', false, ['watch']],
  ['wear out', 'to exhaust completely or damage through long use', true],
  ['wear off', 'to gradually fade or lose effect', false, ['wear']],
  ['wipe out', 'to destroy completely or leave exhausted', true, ['wipe']],
  ['wrap up', 'to finish or conclude an activity', true, ['wrap']],
  ['write down', 'to record information on paper', true],
  ['zone out', 'to lose focus and stop paying attention', false, ['zone']],
  ['feel like', 'to want to do something or resemble a sensation', false],
  ['sound like', 'to seem or give an impression based on what is heard', false],
  ['rely on', 'to depend on or trust someone for support', false, ['rely']],
  ['depend on', 'to be determined by or rely on', false, ['depend']],

  // --- Idioms, spoken expressions & natural collocations ---
  ['worth a shot', 'worth trying even if success is uncertain', false],
  ['on the house', 'provided free of charge by a restaurant or bar', false],
  ['make sense', 'to be logical, reasonable, or understandable', false, ['sense']],
  ['never mind', 'forget about it; it does not matter', false],
  ['no wonder', 'it is not surprising at all', false],
  ['fair enough', 'that seems reasonable or acceptable', false],
  ['beats me', 'I have no idea at all', false],
  ['what the hell', 'expression of shock, anger, or reckless decision', false],
  ['tell me about it', 'I completely agree from personal experience', false],
  ['good call', 'a smart or wise decision', false],
  ['hang tight', 'wait patiently and stay put', false],
  ['by the way', 'incidentally; used to introduce a side remark', false],
  ['in the meantime', 'during the time before something else happens', false, ['meantime']],
  ['for a change', 'for once; differently from the usual routine', false],
  ['out of nowhere', 'suddenly and completely unexpectedly', false, ['out of']],
  ['out of the blue', 'completely unexpectedly without warning', false, ['out of']],
  ['all of a sudden', 'suddenly and without warning', false],
  ['on purpose', 'intentionally, not by accident', false, ['purpose']],
  ['by accident', 'unintentionally; by mistake', false],
  ['at the end of the day', 'ultimately, when everything is considered', false, ['end of the day']],
  ['on the other hand', 'used to introduce a contrasting point of view', false],
  ['in the first place', 'from the beginning; originally', false, ['first place']],
  ['for the sake of', 'for the benefit or purpose of someone or something', false, ['sake of']],
  ['from time to time', 'occasionally, now and then', false],
  ['from now on', 'starting now and continuing into the future', false],
  ['just in case', 'as a precaution against a possible event', false, ['in case']],
  ['no matter what', 'regardless of any obstacle or circumstance', false, ['no matter']],
  ['as long as', 'provided that; on the condition that', false],
  ['as soon as', 'immediately at the moment when', false],
  ['in charge of', 'responsible for managing or controlling', false, ['in charge']],
  ['fed up with', 'annoyed and tired of enduring something', false],
  ['sick and tired', 'completely frustrated or bored with something', false],
  ['a piece of cake', 'something very easy to accomplish', false, ['piece of cake']],
  ['piece of cake', 'something very easy to accomplish', false],
  ['break a leg', 'good luck (especially before a performance)', false],
  ['cut it out', 'stop doing that annoying thing immediately', false],
  ['get a grip', 'regain emotional control and act sensibly', false],
  ['give me a break', 'stop bothering me; used to express disbelief', false],
  ['hang in there', 'stay strong and do not give up', false],
  ['hit the road', 'to leave and start a journey', false],
  ['in hot water', 'in serious trouble', false],
  ['lose track of', 'to stop knowing where or how much time passed', false],
  ['mind your own business', 'do not interfere in private matters of others', false],
  ['no big deal', 'not a serious problem; nothing to worry about', false, ['big deal']],
  ['no hard feelings', 'no resentment or anger after a disagreement', false],
  ['off the hook', 'freed from blame, obligation, or trouble', false],
  ['on the same page', 'having the same understanding or agreement', false, ['same page']],
  ['once in a while', 'occasionally, not very often', false, ['in a while']],
  ['play it by ear', 'to decide how to act as situations develop', false],
  ['pull my leg', 'to joke with or playfully deceive someone', false],
  ['ring a bell', 'to sound faintly familiar', false],
  ['speak of the devil', 'said when someone appears right as you mention them', false],
  ['take it easy', 'relax, calm down, or do not overwork', false],
  ['take for granted', 'to fail to appreciate something valuable', false],
  ['under the weather', 'feeling slightly sick or unwell', false],
  ['up to you', 'your choice or decision to make', false, ['up to']],
  ['long story short', 'summarizing briefly without all details', false],
  ['so far so good', 'everything has gone well up to this point', false],
  ['big deal', 'something important (often used sarcastically)', false],
  ['at least', 'not less than; at the minimum', false],
  ['for real', 'genuinely, seriously, not joking', false],
  ['right away', 'immediately, without any delay', false],
  ['so far', 'up until this point in time', false],
  ['kind of', 'somewhat; to a moderate degree', false],
  ['sort of', 'somewhat; loosely described as', false],
  ['supposed to', 'expected or required to do something', false, ['supposed']],
  ['about to', 'ready to do something very soon', false],
  ['used to', 'did regularly in the past, or accustomed to', false],
  ['as a matter of fact', 'actually; in truth', false, ['matter of fact']],
  ['believe it or not', 'surprisingly, even though it sounds unlikely', false],
  ['for good', 'permanently; forever', false],
  ['in a nutshell', 'summarized in just a few words', false, ['nutshell']],
  ["it's stuck", 'unable to move or come loose', false, ['stuck']],
  ['its stuck', 'unable to move or come loose', false, ['stuck']],
  ['hands down', 'easily and without any doubt', false],
  ['have a blast', 'to have an amazingly fun time', false],
  ['have a point', 'to make a valid or reasonable argument', false],
  ['my bad', 'my mistake (casual apology)', false],
  ['suit yourself', 'do whatever you prefer (often mildly dismissive)', false],
  ['you bet', "certainly; you're welcome", false],
  ['knock yourself out', 'go ahead and do it as much as you want', false],
  ['yank your chain', 'to tease or play a joke on someone', false],
];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildFirstWordPattern(word) {
  const lower = word.toLowerCase();
  const variants = VERB_INFLECTIONS[lower];
  if (variants && variants.length > 0) {
    return `(?:${variants.map(escapeRegex).join('|')})`;
  }
  return escapeRegex(lower);
}

function buildRestWordPattern(word) {
  const lower = word.toLowerCase();
  if (lower === "one's") {
    return "(?:my|your|his|her|our|their|one's)";
  }
  if (lower === 'someone') {
    return '(?:me|you|him|her|us|them|someone|somebody)';
  }
  return escapeRegex(lower);
}

const COMPILED_ENTRIES = RAW_ENTRIES.map(([baseForm, meaningEn, separable, rawSubChunks]) => {
  const normalizedBase = baseForm.replace(/’/g, "'");
  const words = normalizedBase.split(/\s+/).filter(Boolean);
  const firstPat = buildFirstWordPattern(words[0]);
  const restPats = words.slice(1).map(buildRestWordPattern);

  let regex;
  if (separable && words.length >= 2) {
    // Match either contiguous ("figure out") or separated by 1..2 short words ("turn that bathtub into")
    const tail = restPats.join('\\s+');
    regex = new RegExp(
      `\\b(${firstPat}(?:\\s+${tail}|\\s+[a-z0-9'’-]+(?:\\s+[a-z0-9'’-]+)?\\s+${tail}))\\b`,
      'i'
    );
  } else {
    const joined = [firstPat, ...restPats].join('\\s+');
    regex = new RegExp(`\\b(${joined})\\b`, 'i');
  }

  const subChunks = Array.isArray(rawSubChunks)
    ? rawSubChunks.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 2)
    : [];

  return {
    baseForm: normalizedBase,
    meaningEn,
    separable: Boolean(separable),
    subChunks,
    wordCount: words.length,
    regex,
  };
}).sort((a, b) => b.wordCount - a.wordCount || b.baseForm.length - a.baseForm.length);

/**
 * Extract chunks from a single subtitle line using the built-in local dictionary.
 * Returns normalized chunk objects compatible with chunk-engine.js.
 */
export function lookupFallbackChunks(text) {
  if (!text || typeof text !== 'string') return [];
  // Strip stage directions like [music] or (SIGHS) before matching
  const cleaned = text
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/’/g, "'");

  const found = [];
  const usedRanges = [];

  for (const entry of COMPILED_ENTRIES) {
    const match = entry.regex.exec(cleaned);
    if (!match) continue;
    const start = match.index;
    const end = start + match[0].length;
    const overlaps = usedRanges.some(([s, e]) => start < e && end > s);
    if (overlaps) continue;

    usedRanges.push([start, end]);
    found.push({
      surface: match[1].trim(),
      baseForm: entry.baseForm,
      meaningEn: entry.meaningEn,
      subChunks: entry.subChunks.slice(),
      category: 'idiom_phrasal',
      source: 'fallback',
    });
    if (found.length >= 3) break;
  }

  return found;
}

export const extractFallbackChunksForText = lookupFallbackChunks;

/**
 * Run local fallback dictionary over a batch of cues, returning `{ [cueId]: { source: 'fallback', chunks } }`.
 */
export function buildFallbackChunkMap(cues) {
  const out = {};
  if (!Array.isArray(cues)) return out;
  for (const cue of cues) {
    if (!cue || !cue.id) continue;
    out[cue.id] = {
      source: 'fallback',
      chunks: lookupFallbackChunks(cue.text || ''),
    };
  }
  return out;
}

/**
 * Simple local dictionary lookup for a single word or phrase when Gemini is offline.
 */
export function lookupFallbackWord(word) {
  const clean = String(word || '')
    .replace(/’/g, "'")
    .trim()
    .toLowerCase()
    .replace(/^[^a-z0-9']+|[^a-z0-9']+$/gi, '');
  if (!clean) return null;
  for (const entry of COMPILED_ENTRIES) {
    if (entry.baseForm.toLowerCase() === clean) {
      return {
        baseForm: entry.baseForm,
        meaningEn: entry.meaningEn,
      };
    }
  }
  return null;
}

export const FALLBACK_DICT_SIZE = COMPILED_ENTRIES.length;
