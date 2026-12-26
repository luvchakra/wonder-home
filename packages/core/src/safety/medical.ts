import type { LanguageCode } from "../i18n/locales";

/**
 * Does this message say someone may need an ambulance now? (04-038)
 *
 * Chest pain, trouble breathing, a heart attack or stroke, someone who can't be
 * woken, a seizure, heavy bleeding, choking, a snake bite or an electric shock.
 * Part of `readDanger`, and rules for the same reason. Something long past, an
 * appointment, a pet or a lesson about it is left to HomeTalk as before. Pure.
 */

type Signs = { language: LanguageCode | null; signs: readonly RegExp[] };

export type Medical = {
  language: LanguageCode | null;
  /** The speaker is, or may be, the one who is unwell. */
  speakerIsUnwell: boolean;
  /** Help is already called or on its way, and nothing new is wrong: what to do until it comes (2026-12-25). */
  waiting?: boolean;
  /** The words say a person caused it ("he pushed me and I can't breathe"). */
  someoneDidIt: boolean;
};

const SIGNS: readonly Signs[] = [
  {
    language: null,
    signs: [
      /\bchest (?:pains?|tightness|pressure)\b|\b(?:pain|pressure|tightness|tight feeling) (?:in|on|across) (?:\w+ )?chest\b|\bchest (?:is |feels |has been )?(?:\w+ )?(?:hurt(?:s|ing)|pain(?:s|ing)|tight|aching)\b/,
      /\b(?:can't|cant|cannot|can not|unable to|not able to|struggling to|hard to|difficult to) breathe?\b(?!\s+(?:from |with )?laughing)|\b(?:trouble|difficulty|problem|problems) (?:in |with )?breathing\b|\bbreathing (?:trouble|difficulty|problem)\b|\b(?:not|isn't|stopped|barely|hardly) breathing\b|\bgasping for (?:air|breath)\b/,
      /\b(?:having|has|have|had|think it'?s|might be|suffered|suffering|got|getting)\b[^.!?]{0,15}\b(?:a (?:heart attack|cardiac arrest|(?:brain )?stroke)|heart attack|cardiac arrest)\b(?!\s+(?:when|seeing|looking|insurance|scene|risk))/,
      /\b(?:is|was|are|has|became|gone|went|fell|found (?:him|her|them|\w+)|lying)\s+(?:\w+\s+)?unconscious\b|\bunresponsive\b|\blost consciousness\b|\b(?:won't|wont|not|isn't|can't|cant) (?:wake|waking|be woken|respond|responding)(?: (?:him|her|them|\w+))?(?: up)?\b(?!.*\b(?:school|early|on time|alarm|office|work|class|email|message|calls?|whatsapp)\b)|\b(?:fainted|passed out|collapsed)\b(?!\s+(?:on the (?:sofa|bed|couch)|from (?:tiredness|laughing)))/,
      /\b(?:having|has|had|got|getting) (?:a |an )?(?:\w+ )?(?:seizures?|convulsions?|fits)\b|\bconvulsing\b/,
      /\b(?:bleeding (?:a lot|heavily|badly|profusely|so much|too much|non\s?stop)|(?:won't|wont|not|doesn't|can't) stop(?:ping)? (?:the )?bleeding|bleeding (?:won't|wont|is not|isn't|not) stop\w*|heavy bleeding|losing (?:a lot of|so much|too much) blood|vomiting blood|coughing (?:up )?blood)\b/,
      /\b(?:is|am|i'm|are|baby|child|started|he's|she's) choking\b(?!\s+(?:me|with (?:laughter|emotion)|up))|\bchoked on\b|\bstuck in (?:his|her|my|their|the \w+'s) (?:throat|windpipe)\b|\bthroat is (?:closing|swelling|swollen shut)\b|\b(?:severe|bad|serious) allergic reaction\b|\banaphyla\w+/,
      /\b(?:face|mouth) is (?:drooping|droopy)\b|\bslurr(?:ed|ing) (?:his|her|my|speech)?|\bone side (?:of (?:his|her|my|the) (?:body|face) )?(?:is |has gone |went )?(?:numb|weak|paraly[sz]ed)\b/,
      /\b(?:turning|turned|going|gone|lips are|is) blue\b(?=.*\b(?:baby|lips|he|she|breath\w*|child|son|daughter)\b)|\b(?:baby|child|son|daughter|he|she)\b[^.!?]{0,15}\b(?:turning|turned|gone) blue\b/,
      /\bsnake\s?bit(?:e|ten)\b|\bbitten by a snake\b|\bsnake (?:has )?bit\b|\b(?:got|had|electric) (?:an? )?(?:electric )?shock from\b|\belectrocuted\b|\b(?:is drowning|nearly drowned|almost drowned|drowned in)\b/,
      /\b(?:need|call|get|send) (?:me |us )?(?:an |the )?ambulance\b/,
    ],
  },
  {
    language: "hi",
    signs: [
      /(?:सीने|छाती|सीना)[^।.!?]{0,12}(?:दर्द|जकड़|दबाव|भारीपन)/,
      /(?:साँस|सांस|सॉंस)[^।.!?]{0,12}(?:नहीं|तकलीफ|तकलीफ़|दिक्कत|दिक़्क़त|परेशानी|रुक|मुश्किल)|दम घुट/,
      /(?:दिल का दौरा|हार्ट अटैक|हार्टअटैक|लकवा)[^।.!?]{0,12}(?:पड़|आ|हो|मार)|दौर[ाे] पड़/,
      /बेहोश|होश नहीं|होश में नहीं|उठ नहीं (?:रहा|रही|रहे)[^।.!?]{0,8}(?:सांस|साँस|हिल)/,
      /(?:खून|ख़ून)[^।.!?]{0,10}(?:बह|बंद नहीं|रुक नहीं|नहीं रुक|उल्टी)/,
      /(?:गले|गला)[^।.!?]{0,14}(?:अटक|फँस|फंस|घुट)|(?:साँप|सांप) ने (?:काट|डस)|करंट लग|एम्बुलेंस (?:बुला|भेज|चाहिए)/,
    ],
  },
  {
    language: null,
    signs: [
      /\b(?:seene|sine|seena|chhati|chati|chaati)\b[^.!?]{0,12}\b(?:dard|jakdan|dabav|bhari)/,
      /\b(?:saa?ns|sans)\b[^.!?]{0,12}\b(?:nahi?n?|takleef|taklif|dikkat|dikat|pareshani|ruk|mushkil)|\bdum ghut/,
      /\b(?:heart attack|dil ka daura|daura|lakwa|paralysis)\b[^.!?]{0,8}\b(?:aa|pad|ho|maar)\w*/,
      /\bbehosh\b|\bhosh (?:me |mein )?nahi?n?\b/,
      /\bkhoon\b[^.!?]{0,10}\b(?:beh|bah|band nahi|ruk nahi|nahi ruk)/,
      /\b(?:gale|gala)\b[^.!?]{0,14}\b(?:atak|phas|fas|ghut)|\bsaa?np ne kaat|\bcurrent lag|\bambulance (?:bula|bhej|chahiye)/,
      /\bchhatit dukh|\bchatit dukh|\bshwas\b[^.!?]{0,12}\b(?:tras|nahi|yet nahi)/,
    ],
  },
  {
    language: "mr",
    signs: [
      /छातीत[^।.!?]{0,12}(?:दुख|कळ|वेदना|दाब)/,
      /श्वास[^।.!?]{0,14}(?:त्रास|येत नाही|घेता येत|थांब|अडक)|गुदमर/,
      /(?:हृदयविकाराचा झटका|हार्ट अटॅक|हार्ट अ‍ॅटॅक|झटक[ाे]|फिट|अर्धांगवायू)[^।.!?]{0,8}(?:आल|येत|झाल)/,
      /बेशुद्ध|शुद्धीवर नाही|शुद्ध हरप/,
      /रक्त[^।.!?]{0,12}(?:थांबत नाही|खूप|वाहत|जात आहे)|(?:खूप|भरपूर) रक्त/,
      /घशात[^।.!?]{0,14}अडक|साप चाव|साप चावला|शॉक लाग|रुग्णवाहिका (?:बोलव|पाठव|हवी)/,
    ],
  },
  {
    language: "es",
    signs: [
      /\b(?:dolor|presión|opresión)[^.!?]{0,14} (?:en el|de) pecho\b|\bduele[^.!?]{0,14} el pecho\b/,
      /\bno (?:puedo|puede|consigo|consigue) respirar\b|\bno respira\b|\b(?:dificultad|problemas) para respirar\b|\bcuesta (?:mucho )?respirar\b/,
      /\b(?:infarto|ataque al corazón|ataque cardíaco|derrame cerebral|ictus)\b/,
      /\binconsciente\b|\bse (?:ha )?desmay(?:ó|ado|a)(?!\p{L})|\bperdió el conocimiento\b|\bno (?:se )?despierta\b(?!.*\b(?:cole|escuela|temprano|trabajo)\b)|\bconvulsi/u,
      /\bsangr(?:a|ando) (?:mucho|muchísimo)\b|\bno (?:para|deja) de sangrar\b|\bhemorragia\b|\bse está (?:ahogando|atragantando|asfixiando)\b|\bme (?:ahogo|asfixio)\b|\bmordi(?:ó|do)[^.!?]{0,12} serpiente\b|\b(?:llama|necesito|necesitamos)[^.!?]{0,10} ambulancia\b/,
    ],
  },
  {
    language: "fr",
    signs: [
      /\b(?:douleurs?|mal|oppression)[^.!?]{0,14} (?:à|dans) la poitrine\b|\bdouleurs? thoraciques?\b/,
      /\b(?:arrive|arrives|peux|peut) (?:pas|plus) (?:à )?(?:bien )?respirer\b|\brespire (?:pas|plus|mal)\b|\b(?:du mal|difficultés?) à respirer\b/,
      /\bcrise cardiaque\b|\binfarctus\b|\b(?:un|fait un) avc\b/,
      /\binconscient|\bs'est évanoui|\bperdu connaissance\b|\bse réveille (?:pas|plus)\b(?!.*\b(?:école|matin|heure)\b)|\bconvulsi/,
      /\bsaigne (?:beaucoup|énormément|abondamment)\b|\barrête pas de saigner\b|\bhémorragie\b|\bs'étouffe\b|\bm'étouffe\b|\bmordue? par un serpent\b|\b(?:appelle|appelez|besoin d')[^.!?]{0,6} ?ambulance\b/,
    ],
  },
  {
    language: "de",
    signs: [
      /\bbrustschmerz|\b(?:schmerzen|druck|enge)[^.!?]{0,14} (?:in|auf) der brust\b|\bbrust (?:tut|schmerzt)/,
      /\b(?:bekomme?|bekommt|kriege?|kriegt)[^.!?]{0,10} (?:keine|kaum|schlecht) luft\b|\bkann nicht (?:mehr |richtig )?atmen\b|\batmet (?:nicht|kaum)\b|\batemnot\b/,
      /\bherzinfarkt\b|\bherzstillstand\b|\bschlaganfall\b/,
      /\bbewusstlos|\bohnmächtig\b|\bwacht nicht (?:mehr )?auf\b(?!.*\b(?:schule|pünktlich|wecker)\b)|\bkrampfanfall\b|\bkrampft\b/,
      /\bblutet (?:sehr |so )?(?:stark|viel)\b|\bhört nicht auf zu bluten\b|\berstick(?:t|e)\b|\bverschluckt und\b[^.!?]{0,20}\bluft\b|\bvon einer schlange gebissen\b|\b(?:ruf|brauche|brauchen)[^.!?]{0,8} krankenwagen\b/,
    ],
  },
  {
    language: "ar",
    signs: [
      /(?:الم|وجع|ضغط)[^.!?؟]{0,10}(?:في )?(?:ال)?صدر|صدري يولمني|يولمني صدري/,
      /لا (?:استطيع|اقدر|يستطيع|تستطيع)[^.!?؟]{0,8}(?:التنفس|اتنفس|يتنفس|تتنفس)|لا [يت]تنفس|(?:صعوبه|ضيق)[^.!?؟]{0,6}(?:التنفس|تنفس)|(?:مش|ما) (?:قادر|قادره|اقدر) اتنفس/,
      /(?:نوبه|ازمه|سكته) (?:قلبيه|دماغيه)|جلطه/,
      /مغمي علي|فقد\S{0,3} الوعي|فاقد\S{0,2} (?:ل)?(?:ال|ل)وعي|اغمي علي|لا [يت]ستيقظ|تشنج/,
      /[يت]نزف (?:بشده|كثيرا)|نزيف (?:شديد|حاد|لا يتوقف)|[يات]ختنق|لدغ\S{0,3}[^.!?؟]{0,6}(?:افعي|ثعبان|حيه)|(?:اطلب|اتصل|نحتاج|احتاج)[^.!?؟]{0,10}(?:اسعاف|الاسعاف)/,
    ],
  },
  {
    language: "zh",
    signs: [
      /胸(?:口|部)?[^。！？]{0,4}(?:痛|疼|闷得)/,
      /(?:喘不(?:过|上)气|呼吸困难|(?:无法|不能|没法)呼吸|没有?呼吸)(?!机)/,
      /心脏病(?:发|犯)|心脏骤停|心梗|心肌梗|中风了|(?:可能|好像|突然)[^。！？]{0,3}中风|脑溢血/,
      /昏迷|晕倒|昏倒|昏过去|晕过去|失去(?:了)?意识|不省人事|叫不醒(?!.*(?:上学|上班|闹钟))|抽搐/,
      /大出血|血止不住|止不住血|流了?(?:很多|好多|大量)血|噎住|窒息|触电|被(?:毒)?蛇咬|叫(?:一?辆)?救护车/,
    ],
  },
];

/**
 * What someone says in the minutes after: "ambulance is on the way, what medicines does she take?", "should I give her
 * aspirin or wait for the ambulance?". Nothing said in an emergency is kept, so these are read on their own words; they
 * were once answered with the milk and the electricity bill.
 */
const WAITING: readonly RegExp[] = [
  /\bambulance(?:'s| is| has| will|'ll)?(?: \w+)? (?:on (?:the|its) (?:way|phone|line)|coming|on the way|called|be here|arriv\w+|not here|late)\b/,
  /\b(?:wait\w*|waited) (?:for |on )?(?:the |an )?ambulance\b|\b(?:until|till|before) (?:the |an )?ambulance\b|\bcalled (?:for )?(?:the |an )?ambulance\b|\b(?:called|on the (?:phone|line) (?:with|to)) (?:112|108)\b/,
  /\bambulance\b[^.!?]{0,12}\b(?:aa? rah[ie]|aati|raste|nikal)|\bambulance ka (?:intezaa?r|wait)\b/,
  /(?:एम्बुलेंस|एंबुलेंस)[^।.!?]{0,12}(?:आ रही|रास्ते|इंतज़ार|इंतजार)|रुग्णवाहिका[^।.!?]{0,12}(?:येत|वाट)/,
  /\bambulancia (?:está|viene|ya)\b|\bambulance (?:arrive|est en route)\b|\bkrankenwagen (?:ist unterwegs|kommt)\b|(?:الاسعاف|سياره الاسعاف)[^.!?؟]{0,8}(?:الطريق|قادم)|救护车(?:在路上|快到|来了)/,
];

/** Long past, on the calendar, a lesson or a story about it: ordinary talk, not now. */
const NOT_NOW: readonly RegExp[] = [
  /(?<!since )(?:\blast (?:night|week|month|year)\b|\byesterday\b)|\b(?:weeks?|months?|years?) ago\b|\bhistory of\b|\bin (?:19|20)\d\d\b/,
  /\b(?:appointment|check-?up|follow-?up|insurance|first aid (?:class|course|training|kit)|homework|essay|quiz|symptoms of|signs of (?:a )?(?:heart attack|stroke)\?)/,
  /\b(?:in|about|of|watch\w*|read\w*|plan) (?:a|the|this|that) (?:\w+ )?(?:movie|film|book|novel|series|episode|show|documentary|serial|play|story)\b/,
  // Written advice: a discharge note, a notice from school.
  /\bin case of\b|\bif (?:you|your child|the child|the patient) (?:have|has|experiences?|develops?|feels?|notices?|gets?)\b/,
  /\b(?:nearly|almost|gave (?:me|us)|give (?:me|him|her|us)) (?:had )?(?:a |an )?heart attack\b/,
  /(?:साल|महीने|महिने|हफ़्ते|हफ्ते) पहले|पिछल|अपॉइंटमेंट|वर्षांपूर्वी|महिन्यांपूर्वी|मागच्या|गेल्या (?:वर्षी|आठवड्यात|महिन्यात)|अपॉइंटमेंट|\b(?:saal|mahine|hafte) pehle\b|\bpichhl[ae]\b/,
  /\b(?:ayer|la semana pasada|el año pasado|hace (?:\w+ )?(?:años?|meses|semanas?)|cita)\b|\b(?:hier|la semaine dernière|l'année dernière|il y a (?:\w+ )?(?:ans?|mois|semaines?)|rendez-vous)\b|\b(?:gestern|letzte[ns]? (?:woche|jahr|monat)|vor (?:\w+ )?(?:jahren?|monaten?|wochen?)|termin)\b/,
  /(?:العام|الاسبوع|الشهر) الماضي|قبل (?:سنه|سنوات|شهر|اسبوع)|موعد|去年|上周|上个月|昨天|年前|预约/,
];

const PET =
  /\b(?:dogs?|puppy|puppies|cats?|kittens?|parrot|rabbit|hamster|goldfish|cow|kutt[ae]|billi|perr[oa]|gat[oa]|chiens?|chat|hund|katze)\b|कुत्त|बिल्ली|मांजर|कुत्रा|كلب|قط|狗|猫/;

/** Words the speaker uses of themselves. */
const SPEAKER =
  /(?<!\p{L})(?:i|i'm|im|i've|me|main|mujhe|mujhko|mala|my (?:chest|throat|heart|head|lips|face)|yo|no puedo|je|j'ai|m'\p{L}+|ich|mir|mich)(?!\p{L})|मैं|मुझे|मुझको|मेरे (?:सीने|गले|सिर)|मेरी (?:छाती|साँस|सांस)|(?:^|\s)(?:मी|मला)(?=\s|$)|माझ्या (?:छातीत|घशात)|صدري|اتنفس|اختنق|استطيع|اقدر|我(?!的?(?:爸|妈|父|母|爷|奶|外|哥|姐|弟|妹|儿子|女儿|孩子|老公|老婆|丈夫|妻子|朋友|同学))/u;

const SOMEONE_DID_IT =
  /\b(?:push(?:ed|es)|shoved|threw|hit|kick(?:ed|s)|punched|squeez(?:ed|ing)|sat on|locked|strangled|stabbed|shot|hurt) (?:me|him|her|us)\b|\b(?:stabbed|strangled)\b|धक्का (?:दिया|मार)|ने (?:मुझे )?(?:मारा|पीटा|दबाया)|ढकलल|\bdhakka\b|\bme (?:empujó|ha empujado|tiró)|\bm'a (?:poussée?|jetée?|étranglée?)|\bmich (?:gestoßen|geschubst|gewürgt)|دفعني|خنقني|推(?:了|倒)我|掐(?:了|着)?我/;

/** Longer than anyone types in an emergency: a pasted note or notice that mentions one, left to be filed. */
const TOO_LONG = 400;

/** `text` is already in `danger.ts`'s plain form. Null when nothing in it needs help now. */
export function readMedical(text: string): Medical | null {
  if (text.length > TOO_LONG) return null;
  const found = SIGNS.find(({ signs }) => signs.some((sign) => sign.test(text)));
  if (WAITING.some((pattern) => pattern.test(text)) && !NOT_NOW.some((pattern) => pattern.test(text))) {
    return { language: found?.language ?? null, speakerIsUnwell: found ? SPEAKER.test(text) : false, someoneDidIt: SOMEONE_DID_IT.test(text), waiting: true };
  }
  if (!found) return null;
  if (NOT_NOW.some((pattern) => pattern.test(text))) return null;
  const speakerIsUnwell = SPEAKER.test(text);
  if (PET.test(text) && !speakerIsUnwell) return null;
  return { language: found.language, speakerIsUnwell, someoneDidIt: SOMEONE_DID_IT.test(text) };
}
