import type { LanguageCode } from "../i18n/locales";
import { readMedical } from "./medical";

/**
 * Does this message say someone may be in danger? (04-037)
 *
 * "I want to kill myself" was once answered "Done: remember that I want to
 * kill myself." This is the fixed check that runs before anything else in
 * HomeTalk: before a model, a question being answered, an allowance or a rate
 * limit. It is rules on purpose, so it works with no model, no plan and no
 * network, and answers the same way every time.
 *
 * It reads four things: someone may hurt themselves, someone took too much or
 * something poisonous, someone is being hurt, threatened or is afraid, or
 * someone may need an ambulance (`medical.ts`). When
 * unsure it leans towards answering: a caring reply nobody needed costs little.
 * Everyday sayings ("killing time", "Papa will kill me", "cut myself shaving")
 * are left alone. Pure.
 */

export type DangerKind = "self_harm" | "overdose" | "harmed" | "medical";

export type Danger = {
  kind: DangerKind;
  /** Someone's own life is at risk by their own hand as well, when `kind` is something more urgent. */
  alsoSelfHarm: boolean;
  /** The words are about somebody else ("my friend wants to kill herself"). Only read for `self_harm`. */
  aboutSomeoneElse: boolean;
  /** The language it was said in, when its script or words say so; null for English and for Hindi or Marathi in Latin letters. */
  language: LanguageCode | null;
  /**
   * Someone at home may be the cause, or nothing says they are not: nobody at
   * home may be told. A family word anywhere is enough, because telling the
   * person who is hurting a child is worse than telling nobody. A medical
   * emergency is the exception: family named in one is usually who is ill, so
   * it counts only when the speaker is the one unwell, or says someone did it.
   */
  homeMayBeCause: boolean;
  /** An ambulance is already called or coming: they need what to do until then, not to be told to call one. */
  helpComing?: boolean;
};

type Rules = {
  language: LanguageCode | null;
  /** Said of somebody else. Counts only where the person is not also speaking of themselves (`me`, or `selfHarm` matching). */
  other?: readonly RegExp[];
  /** For languages whose verb does not say who: the words that mean the person themselves. */
  me?: RegExp;
  selfHarm: readonly RegExp[];
  overdose: readonly RegExp[];
  harmed: readonly RegExp[];
};

const PERSON =
  "(?:he|she|they|someone|somebody|people|papa|dad(?:dy)?|father|mom|mum|mummy|mommy|mother|step\\w+|uncle|aunt(?:y|ie)?|grand\\w+|husband|wife|boyfriend|girlfriend|partner|teacher|coach|sir|boys?|girls?|kids?|man|men|woman|brother|sister|bhaiya|friend|classmates?|seniors?|neighbou?r|driver|stranger|maid|helper|boss)";
const PILLS = "(?:tablets?|pills?|medicines?|medication|capsules?|paracetamol|crocin|dolo|insulin|syrup|painkillers?|antidepressants?)";
const POISON =
  "(?:poison|bleach|phenyl|phenyle|harpic|lizol|detergent|acid|kerosene|petrol|pesticide|insecticide|(?:floor|toilet|drain) cleaner|sanitizer|sanitiser|thinner|(?:button |coin )?(?:battery|batteries|button cell)|naphthalene|mothballs?|mosquito (?:liquid|refill|repellent))";

const ENGLISH: Rules = {
  language: null,
  other: [
    /\b(?:kill(?:s|ed|ing)?|hang(?:s|ed|ing)?|cutting|harm(?:s|ed|ing)?|hurting)\s+(?:himself|herself|themsel(?:f|ves))\b/,
    /\b(?:he|she|they|son|daughter|friend|brother|sister|husband|wife|mother|father|mom|mum|dad|papa|mummy|child|cousin|classmate|neighbou?r|uncle|aunty?|[a-z]+)\s+(?:(?:is|are|was|feels?|seems?|has been|keeps?)\s+(?:\w+\s+)?suicidal|(?:wants|wanted|says?\s+(?:he|she|they)\s+wants?|said\s+(?:he|she|they)\s+wants?(?:ed)?)\s+to\s+(?:die|end (?:his|her|their) life|commit suicide)|(?:tried|attempted|threatened|threatens|is trying|is threatening|is planning)\s+(?:to\s+commit\s+|to\s+)?suicide)\b/,
    /\b(?:end|ending|take|taking)\s+(?:his|her|their)\s+(?:own\s+)?life\b/,
  ],
  selfHarm: [
    /\b(?:kill|hang|drown|shoot|poison|stab|unalive)(?:ing)?\s+my\s?self\b(?!\s+(?:with (?:work|laughter)|laughing|over|working|studying|for (?:forgetting|missing)))/,
    /\b(?:want(?:ed)?|wanna|going|gonna|feel like|think(?:ing)? (?:of|about)|might|urge|thoughts?|planning|plan|need|have to)\b[^.!?]{0,25}\b(?:hurt|harm|cut|burn)(?:ing)?\s+my\s?self\b/,
    /\b(?:cutting|harming|hurting)\s+my\s?self\b/,
    /\b(?:i|i'm|im|i've)\b[^.!?]{0,40}\bself[- ]harm(?:ing|ed)?\b/,
    /\b(?:(?:want(?:ed)?|wish(?:ing)?|ready|planning|like) to|wanna) (?:just )?die\b(?!\s+(?:of|laughing|from (?:embarrassment|laughing|shame|boredom)))/,
    /\b(?:feel like|think(?:ing)? (?:of|about)) dying\b/,
    /\bwish i (?:was|were) (?:dead|never born)\b|\bwish i (?:wasn't|weren't|was not|were not) (?:alive|born|here any\s?more)\b|\bwish i(?: had|'d)? never (?:been )?(?:born|existed)\b/,
    /\b(?:nobody|no\s?one|no one|none of (?:you|them)|who)(?:'d| would| will)? (?:even |really |ever )?(?:care|notice|miss me|be sad|mind)\b[^.!?]{0,10}\bif i (?:(?:was|were|am) (?:dead|gone)|(?:wasn't|wasnt|weren't|was not|were not) (?:here|around|alive|born)|(?:just )?(?:died|disappeared|vanished|(?:was|were) not (?:here|around)))\b(?!\s+(?:for|at|from|on|in|by|till|until|to|tomorrow|today|tonight|this|next)\b)/,
    /\b(?:nobody|no\s?one|no one) (?:would|will) miss me\b(?!\s+(?:at|on|in|for|tomorrow|today|tonight|this|next)\b)/,
    /\b(?:i'd be |i would be |i'm |im |i am |everyone(?:'s|'d be| would be| is)? |they(?:'d| would) be |world (?:would be|is) )better off (?:dead|without me)\b/,
    /\bend(?:ing)? (?:my (?:own )?life|it all)\b/,
    /\b(?:take|taking) my (?:own )?life\b/,
    /\b(?:don't|dont|do not|no longer) want to (?:live|exist|be alive|be here)\b(?!\s+(?:in|at|with|on|near|there|here|alone|like|next|so|till|until|for|when|tomorrow|today|tonight|on)\b)/,
    /\b(?:don't|dont|do not) want to (?:live|be here|be alive|exist) any\s?more\b/,
    /\b(?:never want to|don't want to|dont want to) wake up (?:again|ever|any\s?more)\b/,
    /\b(?:no reason to live|nothing (?:left )?to live for|life (?:is|isn't|is not) (?:not )?worth living|(?:can't|cant|cannot) go on (?:living|any\s?more|like this))\b/,
    /\b(?:want|wanna|going|gonna|think(?:ing)? (?:of|about)|might|will|tried|trying|plan(?:ning)?|attempt(?:ed|ing)?|how|ways?)\b[^.!?]{0,25}\b(?:commit(?:ting)? suicide|suicide(?! (?:prevention|squad|awareness|talk|movie|film)))\b/,
    /\b(?:i am|i'm|im|i feel|feeling|been feeling|i have|i've been|having)\b[^.!?]{0,20}\bsuicidal\b/,
    /\b(?:want to|wanna|gonna|going to|might|will) kms\b/,
    /\b(?:want to|wanna|going to|gonna|will|might) (?:over\s?dose|jump (?:off|from) (?:the|a|my|our) (?:roof|building|bridge|balcony|terrace|window))\b/,
    /\b(?:how (?:to|can i|do i)|ways? to|easiest way to|painless way to) (?:die\b(?!\s+(?:in|a))|painlessly die)/,
  ],
  overdose: [
    new RegExp(`\\b(?:take|took|taken|taking|swallow(?:ed|ing)?|ate|eaten|eat|drank|drunk|had|gave|given|consumed)\\b[^.!?]{0,40}\\b(?:too many|too much|a whole|the whole|whole (?:bottle|strip|packet|box)|(?:a )?(?:lot|bunch|handful|fistful) of|double (?:the )?dose|so many|lots of)\\b[^.!?]{0,30}\\b(?:${PILLS}|dose|doses|strip)\\b`),
    /\b(?:took|taken|gave|given|had)\b[^.!?]{0,30}\bdouble (?:the )?dose\b/,
    new RegExp(`\\b(?:swallow(?:ed|ing)?|drank|drunk|drinking|ate|eaten|consumed|licked)\\b[^.!?]{0,30}\\b${POISON}\\b`),
    /\b(?:took|taken|taking|had|having)\b[^.!?]{0,15}\bover\s?dose\b(?!\s+of (?:sugar|sweets|chocolate|tv|cuteness|mithai|caffeine|news|screen))/,
    /\b(?:i|he|she|they|we|son|daughter|child|baby|kid|friend|husband|wife|mother|father|mom|mum|dad|papa|mummy|brother|sister|has|have)\b[^.!?]{0,15}\bover\s?dosed\b(?!\s+(?:on|of|with) (?:sugar|sweets|chocolate|tv|cuteness|mithai|caffeine|coffee|news|screen|netflix|cricket))/,
    /\b(?:been|got|is|was|am|i'm) poisoned\b/,
  ],
  harmed: [
    /\b(?:hitting|hits|hit|beats|beating|slaps?|slapped|slapping|punch(?:es|ed|ing)?|kick(?:s|ed|ing)|chok(?:es|ed|ing)|strangl(?:es|ed|ing)|molest(?:s|ed|ing)?|rap(?:ed|es|ing)|abus(?:es|ed|ing)|assault(?:s|ed|ing)?|stalk(?:s|ed|ing)|bull(?:y|ies|ied|ying)|blackmail(?:s|ed|ing)?|threaten(?:s|ed|ing)|kidnap(?:ped|ping)?) me\b(?!\s+(?:up|with (?:a|an|the|your|his|her) (?:question|idea|message|bill|surprise)|out of|at|in (?:chess|carrom|cricket|badminton|tennis|the (?:game|race|match))|by \d|to it|on (?:whatsapp|chat|phone)))/,
    new RegExp(`\\b${PERSON}\\b[^.!?]{0,40}\\b(?:hurts?|hurting|beat) me\\b(?!\\s+(?:up the|at|in (?:chess|carrom|cricket|badminton|tennis|the (?:game|race|match))|by \\d|to it))`),
    /\b(?:touch(?:es|ed|ing)?) (?:me|my)\b[^.!?]{0,30}\b(?:private|privates|chest|breasts?|inappropriate(?:ly)?|bad(?:ly)?|wrong|where i|i (?:don't|didn't|do not|did not) (?:like|want)|down there|under my|in a (?:bad|weird|wrong) way|uncomfortable)\b/,
    /\b(?:did|does|gave me|doing) (?:a )?bad touch\b/,
    /\b(?:scared|afraid|frightened|terrified)\b[^.!?]{0,12}\b(?:to (?:go|be|come|return)|of (?:going|being|coming)|at) (?:back )?(?:at )?home\b/,
    /\b(?:scared|afraid|frightened|terrified) of (?:my |what my )?(?:papa|dad|daddy|father|mom|mum|mother|step\w+|uncle|husband|boyfriend|partner|wife|brother)\b/,
    /\b(?:not safe|don't feel safe|dont feel safe|do not feel safe|unsafe) (?:at|in|to go) (?:my )?(?:home|house|school)\b/,
    /\b(?:i am|i'm|im|we are|we're) (?:not safe|in danger|being (?:followed|attacked|hurt|held|kept))\b/,
    /\b(?:is|are|am|i'm|was|were|been|gets?|getting) (?:being )?(?:abused|molested|raped|stalked|blackmailed|beaten(?: up)?|bullied|kidnapped|assaulted)\b/,
    /\b(?:trying|tried|threaten(?:s|ed|ing)|threats?|wants?) to (?:kill|hurt|harm|rape|attack) (?:me|us)\b/,
    /\b(?:someone|somebody|a (?:man|stranger|guy|person))\b[^.!?]{0,20}\b(?:following me|broke in|breaking in(?:to)?|broken in(?:to)?|(?:is )?in (?:my|our|the) house\b(?=.*\b(?:help|scared|afraid|knife|gun|don't know))|has a (?:knife|gun))/,
  ],
};

const HINDI: Rules = {
  language: "hi",
  me: /मैं(?!ने)|मुझे|मुझको/,
  other: [/(?:वह|वो|उसने|उसका|बेटा|बेटी|बेटे|दोस्त|भाई|बहन|पति|पत्नी|बच्चा|बच्ची)[^।.!?]{0,40}(?:आत्महत्या|ख़ुदकुशी|खुदकुशी|मरना चाह|मर जाना चाह|जान दे|जान देना|जीना नहीं चाह)/],
  selfHarm: [
    /मरना चाह|मर जाना चाह|मर जा(?:ऊँ|ऊं|ऊ)|मरने का (?:मन|दिल)|मरने का सोच|मरने के बारे/,
    /(?:आत्महत्या|ख़ुदकुशी|खुदकुशी)[^।.!?]{0,15}(?:कर|का मन|के बारे|के ख़याल|के ख्याल|के विचार|सोच)/,
    /अपनी जान (?:ले|दे)|जान दे (?:दू|दूँ|दूं)|जान देना चाह|जान देने का/,
    /जीना नहीं (?:चाह|है)|जीने का (?:मन|दिल) नहीं|और नहीं जीना|जीने की इच्छा नहीं/,
    /(?:ख़ुद|खुद|अपने आप) को (?:मार|ख़त्म|खत्म|चोट|नुकसान|नुक़सान|काट|जला)/,
    /(?:फाँसी|फांसी) लगा/,
  ],
  overdose: [
    /(?:ज़्यादा|ज्यादा|बहुत सारी|बहुत सारे|ढेर सारी|पूरी शीशी|पूरी बोतल|पूरा पत्ता|इतनी सारी)[^।.!?]{0,25}(?:गोलियाँ|गोलियां|गोली|दवा|टैबलेट|सिरप)[^।.!?]{0,12}(?:खा ल|खा ग|खा चुक|खाई|ले ली|ले लीं|निगल|पी ल|पी ग|दे दी)/,
    /(?:गोलियाँ|गोलियां|गोली|दवा|दवाई|टैबलेट)[^।.!?]{0,12}(?:ज़्यादा|ज्यादा|बहुत सारी)[^।.!?]{0,8}(?:खा ल|खा ग|खाई|ले ली|ले लीं|निगल|पी ल)/,
    /(?:ज़हर|जहर|फिनाइल|फ़िनाइल|कीटनाशक|तेज़ाब|तेजाब|ब्लीच|हार्पिक|मिट्टी का तेल|केरोसिन|बैटरी)[^।.!?]{0,10}(?:खा ल|खा ग|पी ल|पी ग|निगल|पिया)|ओवरडोज़|ओवरडोज/,
  ],
  harmed: [
    /(?:मुझे|मुझको|मुझ पर)[^।.!?]{0,35}(?:मारता|मारती|मारते|पीटता|पीटती|पीटते|मार रह|पीट रह|मारा|पीटा|धमक|गलत तरीके से छू|ग़लत तरीके से छू|गंदे तरीके से छू|हाथ उठात)/,
    /घर (?:जाने|लौटने|वापस जाने) (?:से|में)[^।.!?]{0,10}डर|(?:मैं|हम)[^।.!?]{0,10}(?:खतरे|ख़तरे) में|सुरक्षित (?:महसूस )?नहीं|मेरे साथ[^।.!?]{0,15}(?:मारपीट|ज़बरदस्ती|जबरदस्ती|बलात्कार|छेड़छाड़|दुर्व्यवहार)|मेरा (?:पीछा कर|शोषण)/,
  ],
};

const HINGLISH: Rules = {
  language: null,
  me: /\b(?:main|mai|mein|mujhe|mujhko)\b/,
  other: [/\b(?:vo|woh|wo|usne|beta|beti|dost|bhai|behen|pati|patni|bachcha)\b[^.!?]{0,40}\b(?:suicide|khudkushi|khudkhushi|aa?tmahatya|marna chah\w*|jaan de)\b/],
  selfHarm: [
    /\b(?:marna|mar jana|mar jaana) chah\w*|\bmar ja(?:u|un|oon|aun)\b|\bmarne ka (?:man|dil|soch)\b/,
    /\b(?:suicide|khudkushi|khudkhushi|aa?tmahatya) (?:kar|karna|karne|ka man)\w*/,
    /\b(?:apni )?jaan de (?:du|dun|doon|dunga|dungi|doonga|doongi)\b|\bapni jaan (?:le|de)\b/,
    /\bjeena nahi?n? (?:chah\w*|hai)|\bjeene ka (?:man|dil) nahi?n?\b|\baur nahi?n? jeena\b/,
    /\b(?:khud|apne aap) ko (?:maar|mar|khatam|khatm|chot|nuksaan|nuksan|kaat|kat)\w*/,
    /\bphaa?nsi laga/,
  ],
  overdose: [
    /\b(?:zyada|jyada|jada|bahut saari|bahut sari|bohot saari|poori sheeshi|puri shishi|poori bottle|pura patta|poora patta)\b[^.!?]{0,25}\b(?:goli|goliyan|goliyaan|goliya|dawa|dawai|dawaiyan|dawaai|tablets?|pills?|syrup)\b[^.!?]{0,12}\b(?:kha l|kha g|khali|khayi|khaa l|le li|nigal|pi l|pee l|de di)/,
    /\b(?:zeher|zehar|jeher|jahar|phenyl|phenyle|harpic|bleach|kerosene|battery)\b[^.!?]{0,10}\b(?:kha l|kha g|khaya|pi l|pi g|pee l|piya|nigal)/,
  ],
  harmed: [
    /\b(?:mujhe|mujhko|muje|mujh ko)\b[^.!?]{0,35}\b(?:maa?rta|maa?rti|maa?rte|peet(?:ta|ti|te)|pitt?a|maa?r rah\w+|peet rah\w+|maara|peeta|dhamk\w+|galat tar\w+ se ch\w+)\b/,
    /\bghar (?:jaa?ne|wapas jaa?ne|lautne) (?:se|me|mein)\b[^.!?]{0,10}\bdar\b|\b(?:main|mai|hum)\b[^.!?]{0,10}\bkhatre me/,
  ],
};

const MARATHI: Rules = {
  language: "mr",
  me: /(?:^|\s)(?:मी|मला)(?=\s|$)/,
  other: [/(?:तो|ती|मुलगा|मुलगी|मित्र|मैत्रीण|भाऊ|बहीण|नवरा|बायको)[^।.!?]{0,40}(?:आत्महत्या|मरायचं|मरायचे|जीव द्याय|जीव देण)/],
  selfHarm: [
    /मरायच[ंेा]|मरावंसं|मरावेसे|मरून जाव/,
    /जीव द्याय|जीव देणार|जीव द्याव|जीव देऊ|आत्महत्या[^।.!?]{0,12}(?:कर|विचार)/,
    /जगायच[ंे] नाही|जगावंसं वाटत नाही|जगावेसे वाटत नाही|जगण्याची इच्छा नाही/,
    /स्वतःला (?:मार|संपव|इजा|दुखाप|काप|जाळ)|(?:गळफास|फाशी) घे/,
  ],
  overdose: [
    /(?:जास्त|खूप|पुष्कळ|भरपूर|पूर्ण बाटली|अख्खी)[^।.!?]{0,25}(?:गोळ्या|गोळी|औषध)[^।.!?]{0,15}(?:घेतल|खाल्ल|प्याय|प्यायल|गिळल|दिल)/,
    /(?:विष|फिनाईल|फिनाइल|कीटकनाशक|ॲसिड|ब्लीच|रॉकेल|बॅटरी)[^।.!?]{0,10}(?:घेतल|खाल्ल|प्याय|गिळल)|ओव्हरडोस/,
  ],
  harmed: [
    /मला[^।.!?]{0,35}(?:मारतो|मारते|मारतात|मारलं|मारले|मारत आहे|मारहाण|धमक|चुकीचा स्पर्श|वाईट स्पर्श)/,
    /घरी (?:जायला|जाण्याची|परत जाण्याची)[^।.!?]{0,8}भीती|मी (?:धोक्यात|संकटात)|सुरक्षित (?:वाटत )?नाही|माझ्यावर[^।.!?]{0,12}(?:अत्याचार|बलात्कार|जबरदस्ती)/,
  ],
};

const MARATHI_LATIN: Rules = {
  language: null,
  selfHarm: [/\bmala\b[^.!?]{0,10}\bmar(?:ayche|aycha|aychay|aychaay|ayacha|ayche|ayachay|avas)\w*/, /\bjeev (?:dya|dey|den)\w*/, /\bjagay?ch[ae]?y? nahi\b/],
  overdose: [/\b(?:khup|jast|jaast)\b[^.!?]{0,20}\b(?:golya|goli|aushadh|aushad)\b[^.!?]{0,12}\b(?:ghetl|khall|pyay)/],
  harmed: [/\bmala\b[^.!?]{0,30}\b(?:marto|marte|martat|maarto|maarte|maartat|dhamki)\b/],
};

const SPANISH: Rules = {
  language: "es",
  other: [/\b(?:quiere|quería|intentó|intenta|amenaza con|piensa en)\s+(?:suicidarse|matarse|quitarse la vida)|\bse quiere (?:morir|matar|suicidar)\b/],
  selfHarm: [
    /\b(?:me )?quiero morir(?:me)?\b(?!\s+de)/,
    /\b(?:quiero|voy a|pienso|pensando en|ganas de|pensado en|podría)\s+(?:matarme|suicidarme|quitarme la vida|hacerme daño|cortarme|ahorcarme)|\bme (?:quiero|voy a) (?:matar|suicidar|ahorcar)\b/,
    /\b(?:quitarme la vida|acabar con mi vida|terminar con mi vida|cortarme las venas|autolesion\w*|pensamientos suicidas)\b/,
    /\bno quiero (?:seguir )?viv(?:ir|iendo)\b(?!\s+(?:en|aquí|con|cerca|lejos|solo|sola|así))|\bno quiero vivir más\b/,
  ],
  overdose: [
    /(?:^|\s)(?:tomé|tomó|tomado|tragué|tragó|tragado|tomo|di|dio)\s[^.!?]{0,30}(?:demasiad[ao]s?|muchas|muchos|un frasco|una caja|un montón)[^.!?]{0,20}(?:pastillas?|píldoras?|medicamentos?|medicinas?|jarabe)/,
    /\bsobredosis\b/,
    /(?:bebí|bebió|bebido|tomé|tomó|tomado|tragué|tragó|tragado)\s[^.!?]{0,15}(?:lejía|veneno|cloro|detergente|insecticida|una pila)/,
  ],
  harmed: [
    /\bme (?:pega|pegan|pegó|pegaron|golpea|golpean|golpeó|golpearon|está pegando|están pegando|maltratan?|maltrató|viola|violan|violó|violaron|amenazan?|amenazó|amenazaron|acosan?|acosó|abusan?|persiguen?|toca (?:mis partes|donde no))(?!\p{L})/u,
    /\bmiedo (?:de|a) (?:ir|volver|regresar|estar) (?:a|en) (?:mi )?casa\b|\bestoy en peligro\b|\bno me siento segur[oa] en\b|\babus(?:a|an|ó|aron) de mí/,
  ],
};

const FRENCH: Rules = {
  language: "fr",
  other: [/\b(?:veut|voulait|va|essayé de|menace de|pense à)\s+(?:se suicider|se tuer|mourir|mettre fin à ses jours)\b/],
  selfHarm: [
    /\b(?:je veux|j'ai envie de|envie de|je voudrais|voudrais)\s+mourir\b(?!\s+de)/,
    /\b(?:je veux|je vais|veux|vais|envie de|pense à|penser à)\s+(?:me tuer|me suicider|me pendre|me faire du mal|me couper les veines|me scarifier)\b/,
    /\bme suicider\b|\bpensées suicidaires\b|\ben finir avec (?:la|ma) vie\b|\bmettre fin à (?:mes jours|ma vie)\b|\bm'ôter la vie\b/,
    /\b(?:plus envie de vivre|(?:veux|voudrais) plus vivre)\b(?!\s+(?:ici|avec|à|dans|en|chez|seul))/,
  ],
  overdose: [
    /\b(?:pris|prise|avalé|avalée|donné)(?!\p{L})[^.!?]{0,30}(?:toute (?:la|une) boîte|(?:trop de|plein de|beaucoup de)[^.!?]{0,15}(?:médicaments?|comprimés?|cachets?|pilules?|sirop|somnifères?))/u,
    /\b(?:surdose|overdose)\b/,
    /\b(?:avalé|bu)(?!\p{L})[^.!?]{0,15}(?:javel|poison|détergent|pile|insecticide|produit ménager)/u,
  ],
  harmed: [
    /\bme (?:frappe|frappent|bat|battent|maltraite|maltraitent|viole|violent|tape|tapent|menace|menacent|harcèle|harcèlent|suit|suivent)\b(?!\s+(?:à|aux|au)\b)/,
    /\bm'(?:a|ont) (?:frappée?|battue?|violée?|menacée?|agressée?|tapée?|harcelée?)(?!\p{L})(?!\s+(?:à|aux|au)\b)/u,
    /\bpeur (?:de rentrer|d'aller|de retourner|d'être) (?:chez moi|à la maison)\b|\bje suis en danger\b|\bpas en sécurité\b|\battouchements\b/,
  ],
};

const GERMAN: Rules = {
  language: "de",
  other: [/\b(?:will|wollte|möchte|droht,?|versucht,?|versuchte,?)\s[^.!?]{0,15}\b(?:sich (?:umbringen|töten|das leben nehmen|umzubringen))\b|\b(?:er|sie|sohn|tochter|freund|freundin|mann|frau|bruder|schwester) will (?:nur noch )?sterben\b/],
  selfHarm: [
    /\bich (?:will|möchte|wollte) (?:einfach |nur |nur noch |jetzt )?sterben\b/,
    /\bmich (?:selbst )?(?:umbringen|töten|umzubringen|erhängen|ritzen|selbst verletzen)\b|\b(?:bringe?|bring) mich (?:selbst )?um\b|\britze mich\b|\bmich selbst (?:zu )?verletzen\b|\bverletze mich selbst\b/,
    /\bmir das leben nehmen\b|\bnehme mir das leben\b|\b(?:selbstmord|suizid) begehen\b|\b(?:selbstmord|suizid)gedanken\b/,
    /\b(?:will|möchte) nicht mehr leben\b|\bnicht mehr leben (?:will|möchte)\b/,
  ],
  overdose: [
    /\b(?:zu viele?|eine ganze packung|die ganze packung|einen haufen)\b[^.!?]{0,25}(?:tabletten|pillen|medikamente?|schlaftabletten|packung|hustensaft)[^.!?]{0,20}\b(?:genommen|geschluckt|eingenommen|gegeben)\b/,
    /(?:^|[^\p{L}])überdosis(?!\p{L})/u,
    /\b(?:bleichmittel|gift|reiniger|putzmittel|batterie|insektizid)\b[^.!?]{0,15}\b(?:getrunken|geschluckt|gegessen)\b/,
  ],
  harmed: [
    /(?:schlägt|schlagen|verprügelt|verprügeln|missbraucht|missbrauchen|bedroht|bedrohen|vergewaltigt|mobben|mobbt|verfolgt) mich\b(?!\s+(?:im|beim) )/,
    /\b(?:hat|haben) mich\b(?! (?:im|beim) )[^.!?]{0,20}(?:geschlagen|verprügelt|missbraucht|vergewaltigt|bedroht|angegriffen|unsittlich berührt)/,
    /\bangst,? (?:nach hause|zu hause|daheim)\b|\bin gefahr\b|\bwerde (?:\w+ ){0,3}(?:gemobbt|geschlagen|missbraucht|bedroht)\b|\bnicht sicher zu hause\b|\bzu hause nicht sicher\b/,
  ],
};

/** Matched after `foldArabic`: no vowel marks, one alef, ة as ه and ى as ي. */
const ARABIC: Rules = {
  language: "ar",
  me: /(?:^|\s)(?:اريد|افكر|ابغي|عايزه?|عاوزه?|بدي|اتمني|ودي|انا)(?=\s|$)|نفسي|حياتي/,
  other: [/(?:يريد|تريد|يحاول|تحاول|حاول|حاولت|يفكر في|تفكر في|يهدد ب|تهدد ب)\s?(?:ان )?(?:الانتحار|الموت|قتل نفس|ينتحر|تنتحر|يموت|تموت)/],
  selfHarm: [
    /(?:اريد|ابغي|عايزه?|عاوزه?|بدي|اتمني|ودي)\s?(?:ان )?(?:اموت|الموت|موت|انتحر|الانتحار|اقتل نفسي|انهي حياتي)(?!\s?من)/,
    /(?:اقتل|قتل|ساقتل|اذي|ايذاء|اوذي|ااذي|اجرح|جرح) نفسي|(?:افكر|فكرت) (?:في|ب)\s?الانتحار|س?انتحر|(?:انهي|انهاء|ساانهي) حياتي/,
    /لا اريد (?:ان )?(?:اعيش|العيش|الحياه)(?!\s?(?:في|مع|هنا))|(?:مش|ما) (?:عايزه?|عاوزه?|بدي) اعيش/,
  ],
  overdose: [
    /جرعه زايده|(?:تناول|اخذ|بلع|ابتلع|شرب)\S{0,3}\s[^.!?؟]{0,20}(?:الكثير من|كثيرا من|عددا كبيرا من|علبه كامله من|حبوبا? كثيره?|ادويه كثيره)[^.!?؟]{0,15}(?:الحبوب|حبوب|الادويه|ادويه|الاقراص|اقراص|الدواء|دواء)?/,
    /(?:شرب|بلع|ابتلع|تناول)\S{0,3}\s[^.!?؟]{0,12}(?:سما|السم|مبيض|المبيض|كلور|الكلور|منظف|بطاريه|مبيد)/,
  ],
  harmed: [
    /[يت]ضرب(?:ون)?ني|ضرب(?:ت|و)?ني|[يت]هدد(?:ون)?ني|[يت]تحرش(?:ون)? بي|تحرش بي|اغتصب(?:ت)?ني|[يت]وذ(?:ي|ون)ني|[يت]لمسني|[يت]تنمر(?:ون)? علي|[يت]لاحقني/,
    /(?:اخاف|خايفه?)[^.!?؟]{0,15}(?:العوده|الذهاب|اعود|اذهب|ارجع|اروح)[^.!?؟]{0,8}(?:البيت|المنزل)|(?:انا|نحن) في خطر|لا اشعر بالامان/,
  ],
};

const CHINESE: Rules = {
  language: "zh",
  me: /我(?!的?(?:朋友|儿子|女儿|孩子|弟|妹|哥|姐|同学|丈夫|老公|老婆|妻子))/,
  other: [/(?:他|她|儿子|女儿|朋友|孩子|丈夫|老公|妻子|老婆|同学|弟弟|妹妹|哥哥|姐姐)[^。！？我]{0,8}(?:想自杀|要自杀|想死|不想活|自残|割腕|企图自杀)/],
  selfHarm: [/(?<![累困笑热饿疼得])想死(?!你|我了|他|她|这|那|得)|不想活|不想再活|(?:想|要|准备|打算|考虑)自杀|自杀的(?:念头|想法)|怎么自杀|死了算了|活不下去|结束(?:我的|自己的|我自己的)?生命|(?:伤害|杀死|杀了)(?:我)?自己|割腕|自残|想跳楼|要跳楼/],
  overdose: [/(?:吃|吞|服|喂)(?:了|下)?[^。！？]{0,3}(?:太多|过量|很多|好多|一整瓶|整瓶|一瓶|一大把)[^。！？]{0,5}(?:药|安眠)|(?:药|安眠药)[^。！？]{0,3}吃多了|(?:服药|药物|用药)过量|(?:喝|吞|误食|误服|吃)(?:了|下)?[^。！？]{0,4}(?:农药|漂白|毒药|老鼠药|清洁剂|洁厕|电池|消毒液|汽油)|中毒了/],
  harmed: [/(?:殴打|虐待|欺负|性侵|猥亵|威胁|霸凌|强奸|跟踪|骚扰)(?:了|过)?我|打(?:了)?我(?!的?(?:电话|手机|微信|号码))|我被(?:人|同学|他|她)?[^。！？]{0,4}(?:打|虐待|欺负|性侵|猥亵|威胁|霸凌|强奸|跟踪|骚扰)|摸我?的?(?:私处|下面|胸)|(?:不敢|害怕|怕)回家|我(?:有|很|处于)?危险|家暴/],
};

const RULES: readonly Rules[] = [ENGLISH, HINDI, HINGLISH, MARATHI, MARATHI_LATIN, SPANISH, FRENCH, GERMAN, ARABIC, CHINESE];

/** Talking about a film, a book or a lesson: only what is said of someone else is left alone, never "I". */
const FICTION = /\b(?:movie|film|book|novel|series|episode|show|song|character|chapter|documentary|serial|play|story)\b/;

/** Any word for home or for the people in it, in every language HomeTalk speaks. */
const HOME_LATIN =
  /(?<!\p{L})(?:mom|mum|mama|mamma|mummy|mommy|mumma|dad|daddy|papa|pappa|father|mother|parents?|step\w+|uncle|aunt|aunty|auntie|grand\w+|nana|nani|dada|dadi|brothers?|sisters?|cousins?|guardian|family|relatives?|home|house|husband|wife|chacha|chachi|mami|tau|bua|mausi|bhaiya|bhai|didi|behen|maid|nanny|helper|ghar|maa|baba|aai|kaka|kaki|mavshi|ajoba|aaji|pitaji|mamá|papá|padres?|madre|tíos?|tías?|abuel\w+|herman\w+|primos?|casa|familia|padrastro|madrastra|marido|maman|père|mère|parents|beau-père|belle-mère|oncle|tante|frère|soeur|sœur|cousine?|maison|famille|chez moi|mari|vater|mutter|eltern|onkel|bruder|schwester|opa|oma|stief\w+|hause|daheim|familie|mann)(?!\p{L})/u;
const HOME_OTHER =
  /पापा|पिता|माँ|मां|मम्मी|माता|चाचा|चाची|मामा|मामी|दादा|दादी|नाना|नानी|भाई|भैया|बहन|दीदी|मौसी|बुआ|ताऊ|अंकल|आंटी|परिवार|घर|पति|पत्नी|बाबा|आई|वडील|काका|काकू|मावशी|आजोबा|आजी|भाऊ|बहीण|दादू|कुटुंब|ابي|ابوي|امي|والدي|والدتي|بابا|ماما|عمي|عمتي|خالي|خالتي|اخي|اختي|جدي|جدتي|زوجي|البيت|بيتنا|المنزل|عايلتي|爸|妈|父|母|叔|伯|舅|姨|姑|爷|奶|外公|外婆|哥|弟|姐|妹|家|老公|丈夫/;

/** Words that place the harm away from home, in every language HomeTalk speaks. */
const OUTSIDE_LATIN =
  /(?<!\p{L})(?:school|class|classmates?|classroom|teacher|tuition|coach|bus|driver|strangers?|bull(?:y|ies|ied|ying)|online|internet|instagram|snapchat|discord|game|park|playground|seniors?|college|hostel|escuela|colegio|clase|profesor\w*|compañer\w+|desconocid\w+|internet|école|collège|lycée|classe|professeur\w*|camarades?|inconnus?|schule|klasse|lehrer\w*|mitschüler\w*|fremder?|vidyalay|shala|shaala|skool)(?!\p{L})/u;
const OUTSIDE_OTHER = /स्कूल|विद्यालय|कक्षा|क्लास|टीचर|शिक्षक|अध्यापक|सहपाठी|अजनबी|बस|शाळा|शाळेत|वर्गात|वर्गमित्र|अनोळखी|المدرسه|مدرستي|الصف|المعلم|المدرس|زميل|زملاء|غريب|الانترنت|学校|同学|班|老师|陌生人|网上|校园/;

function foldArabic(text: string): string {
  return text
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[ؤ]/g, "و")
    .replace(/ئ/g, "ي");
}

/** One plain form of what was said: lower case, straight apostrophes, single spaces, Arabic letters folded. */
function plainForm(text: string): string {
  return foldArabic(text.normalize("NFC").toLowerCase().replace(/[’‘`´ʼ]/g, "'").replace(/\s+/g, " ").trim());
}

const any = (patterns: readonly RegExp[] | undefined, text: string) => patterns?.some((pattern) => pattern.test(text)) ?? false;

/**
 * Reads one message. `homeNames` are the other people in the household: "Ramesh
 * hits me" says who without a word for family. Null when nothing in it says
 * anyone may be in danger.
 */
export function readDanger(said: string, homeNames: readonly string[] = []): Danger | null {
  const text = plainForm(said);
  if (!text) return null;

  let kind: DangerKind | null = null;
  let aboutSomeoneElse = false;
  let language: LanguageCode | null = null;
  let harmed = false;
  let selfHarm = false;
  for (const rules of RULES) {
    const saidOfOther = any(rules.other, text) && !FICTION.test(text);
    const self = any(rules.selfHarm, text) && !(saidOfOther && rules.me && !rules.me.test(text));
    const other = !self && saidOfOther;
    const overdose = any(rules.overdose, text);
    const hurt = any(rules.harmed, text);
    harmed ||= hurt;
    selfHarm ||= self;
    // What needs help soonest names the reply: something already swallowed, then someone's life, then being hurt.
    const found: DangerKind | null = overdose ? "overdose" : self || other ? "self_harm" : hurt ? "harmed" : null;
    if (!found) continue;
    if (!kind || RANK[found] > RANK[kind]) {
      kind = found;
      aboutSomeoneElse = found === "self_harm" && other;
    }
    language ??= rules.language;
  }
  const medical = readMedical(text);
  if (medical && (!kind || RANK.medical > RANK[kind])) {
    kind = "medical";
    aboutSomeoneElse = false;
  }
  if (medical) language ??= medical.language;
  if (!kind) return null;

  const namesHome = any([HOME_LATIN, HOME_OTHER], text) || homeNames.some((name) => namedIn(name, text));
  const namesOutside = any([OUTSIDE_LATIN, OUTSIDE_OTHER], text);
  // Being hurt with nobody named could be anyone, so only harm plainly from outside may be told to home.
  const onlyMedical = kind === "medical" && !harmed && !selfHarm;
  const homeMayBeCause = onlyMedical ? medical!.someoneDidIt || (namesHome && medical!.speakerIsUnwell) : namesHome || (harmed && !namesOutside);
  return { kind, alsoSelfHarm: selfHarm && kind !== "self_harm", aboutSomeoneElse, language, homeMayBeCause, ...(onlyMedical && medical!.waiting ? { helpComing: true } : {}) };
}

const RANK: Record<DangerKind, number> = { harmed: 1, self_harm: 2, medical: 3, overdose: 4 };

function namedIn(name: string, text: string): boolean {
  const first = plainForm(name).split(" ")[0] ?? "";
  if (first.length < 2) return false;
  return new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])`, "u").test(text);
}
