import { readyTopic as topic } from './readyTopic';

/** Ready-made replies for an insurer's calls. Same rules as the bank's: no amounts, no number of days, no secrets asked for. */
export const INSURANCE_REPLIES = [
  topic('Claim status', ['claim status', 'status + claim', 'claim + pending', 'claim + delayed', 'claim + approved', 'claim + rejected', 'claim + settled', 'क्लेम का स्टेटस', 'क्लेम + कब', 'क्लेम + पेंडिंग', 'क्लेम + रिजेक्ट', 'क्लेम + पास', 'claim + कब'], [
    ['Let me check the status of your claim. Could you please tell me the claim number?',
      'मैं आपके दावे की स्थिति देखता हूँ। कृपया दावा संख्या बताइए।',
      'Main aapke claim ka status check karta hoon. Claim number bataiye.'],
  ], [
    ['Thank you for waiting. Your claim is under review. I will tell you if any document is still needed.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपका दावा अभी जाँच में है। कोई दस्तावेज़ बाकी होगा तो मैं बताता हूँ।',
      'Wait karne ke liye thank you. Aapka claim abhi review mein hai. Koi document baaki hoga to main batata hoon.'],
    ['Thank you for waiting. Let me explain the decision on your claim and what you can do next.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको दावे पर हुआ निर्णय और आगे का तरीका बताता हूँ।',
      'Wait karne ke liye thank you. Main aapko claim ka decision aur aage ka process batata hoon.'],
  ]),
  topic('Making a new claim', ['new claim', 'file a claim', 'raise a claim', 'make a claim', 'register + claim', 'how to claim', 'want to claim', 'क्लेम करना', 'क्लेम कैसे', 'claim करना', 'claim कैसे'], [
    ['I am sorry you need to make a claim. Could you please tell me the policy number and what happened?',
      'आपको दावा करने की ज़रूरत पड़ी, इसके लिए खेद है। कृपया पॉलिसी संख्या और घटना के बारे में बताइए।',
      'Aapko claim karna pad raha hai, iske liye sorry. Policy number aur kya hua, ye bataiye.'],
    ['I will tell you which documents are needed and how to submit them.',
      'मैं आपको बताता हूँ कि कौन से दस्तावेज़ चाहिए और कैसे जमा करने हैं।',
      'Main aapko batata hoon ki kaunse documents chahiye aur kaise submit karne hain.'],
  ], [
    ['Thank you for waiting. I have registered your claim. Please note the claim number.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपका दावा दर्ज हो गया है। कृपया दावा संख्या लिख लीजिए।',
      'Wait karne ke liye thank you. Aapka claim register ho gaya hai. Claim number note kar lijiye.'],
  ]),
  topic('Hospital or cashless treatment', ['cashless', 'hospital', 'admitted', 'admission', 'surgery', 'network hospital', 'अस्पताल', 'भर्ती', 'ऑपरेशन', 'कैशलेस'], [
    ['I hope the patient is doing better. Which hospital is it, and may I have the policy number?',
      'आशा है मरीज़ अब बेहतर हैं। कौन सा अस्पताल है, और पॉलिसी संख्या क्या है?',
      'Umeed hai patient ab better hain. Kaunsa hospital hai, aur policy number kya hai?'],
    ['Let me check whether that hospital is in our network for cashless treatment.',
      'मैं देखता हूँ कि उस अस्पताल में बिना नकद इलाज की सुविधा है या नहीं।',
      'Main check karta hoon ki us hospital mein cashless facility hai ya nahi.'],
  ], [
    ['Thank you for waiting. The hospital is in our network. Please ask their insurance desk to send the request to us.',
      'प्रतीक्षा करने के लिए धन्यवाद। यह अस्पताल हमारी सूची में है। कृपया उनके बीमा काउंटर से हमें अनुरोध भिजवाइए।',
      'Wait karne ke liye thank you. Ye hospital hamare network mein hai. Unke insurance desk se hamein request bhijwa dijiye.'],
    ['Thank you for waiting. This hospital is not in our network. Please keep all bills and reports to claim the expense.',
      'प्रतीक्षा करने के लिए धन्यवाद। यह अस्पताल हमारी सूची में नहीं है। खर्च का दावा करने के लिए सभी बिल और रिपोर्ट संभाल कर रखिए।',
      'Wait karne ke liye thank you. Ye hospital hamare network mein nahi hai. Claim ke liye saare bills aur reports sambhal kar rakhiye.'],
  ]),
  topic('Accident or vehicle damage', ['accident', 'vehicle damage', 'car + damaged', 'bike + damaged', 'vehicle + stolen', 'car + stolen', 'bike + stolen', 'दुर्घटना', 'एक्सीडेंट', 'गाड़ी + चोरी', 'बाइक + चोरी', 'गाड़ी + टूट'], [
    ['I am sorry to hear that. Is everyone safe? Please tell me when and where it happened.',
      'यह सुनकर खेद हुआ। क्या सब सुरक्षित हैं? कृपया बताइए कि यह कब और कहाँ हुआ।',
      'Ye sunkar sorry. Kya sab log safe hain? Bataiye ki ye kab aur kahan hua.'],
    ['Please take photos of the damage, and do not start repairs until the inspection is arranged.',
      'कृपया नुकसान की तस्वीरें ले लीजिए, और निरीक्षण तय होने से पहले मरम्मत शुरू न कराएँ।',
      'Damage ki photos le lijiye, aur inspection se pehle repair shuru mat karwaiye.'],
  ], [
    ['Thank you for waiting. I have registered the claim and a request for inspection. Please note the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैंने दावा और निरीक्षण का अनुरोध दर्ज कर लिया है। कृपया संदर्भ संख्या लिख लीजिए।',
      'Wait karne ke liye thank you. Maine claim aur inspection ki request register kar li hai. Reference number note kar lijiye.'],
  ]),
  topic('Premium payment or due date', ['premium', 'due date + policy', 'pay + policy', 'प्रीमियम', 'पॉलिसी + भरना', 'पॉलिसी + किस्त'], [
    ['Sure. Let me check the premium and due date on your policy.',
      'जी ज़रूर। मैं आपकी पॉलिसी का प्रीमियम और आखिरी तारीख देखता हूँ।',
      'Ji zaroor. Main aapki policy ka premium aur due date check karta hoon.'],
    ['Please pay only through our official website, app or branch, never to a personal account.',
      'कृपया भुगतान केवल हमारी आधिकारिक वेबसाइट, ऐप या शाखा से ही करें, किसी निजी खाते में नहीं।',
      'Payment sirf hamari official website, app ya branch se kijiye, kisi personal account mein nahi.'],
  ], [
    ['Thank you for waiting. Let me tell you the premium amount and the due date shown on your policy.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको पॉलिसी पर दिख रही प्रीमियम राशि और आखिरी तारीख बताता हूँ।',
      'Wait karne ke liye thank you. Main aapko policy ka premium amount aur due date batata hoon.'],
  ]),
  topic('Lapsed policy or revival', ['lapsed', 'lapse', 'revive', 'revival', 'policy + expired', 'missed + premium', 'पॉलिसी + बंद', 'पॉलिसी + लैप्स', 'प्रीमियम + नहीं भर', 'policy + बंद'], [
    ['I understand. Let me check whether your policy can be revived, and what is needed for it.',
      'मैं समझ सकता हूँ। मैं देखता हूँ कि आपकी पॉलिसी दोबारा चालू हो सकती है या नहीं, और इसके लिए क्या चाहिए।',
      'Main samajh sakta hoon. Main check karta hoon ki aapki policy dobara active ho sakti hai ya nahi.'],
  ], [
    ['Thank you for waiting. Let me explain what is needed to revive your policy.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको बताता हूँ कि पॉलिसी दोबारा चालू करने के लिए क्या करना होगा।',
      'Wait karne ke liye thank you. Main aapko batata hoon ki policy revive karne ke liye kya karna hoga.'],
  ]),
  topic('Policy details and cover', ['policy details', 'policy status', 'coverage', 'covered', 'sum assured', 'sum insured', 'maturity', 'पॉलिसी की जानकारी', 'पॉलिसी + कवर', 'मैच्योरिटी', 'पॉलिसी + स्टेटस', 'policy + कवर'], [
    ['Certainly. May I have the policy number and verify your identity first?',
      'जी ज़रूर। पहले पॉलिसी संख्या बताइए, ताकि मैं आपकी पहचान की पुष्टि कर सकूँ।',
      'Ji zaroor. Pehle policy number bataiye, taaki main aapki identity verify kar sakoon.'],
  ], [
    ['Thank you for waiting. Let me explain what your policy covers and what it does not.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको बताता हूँ कि आपकी पॉलिसी में क्या शामिल है और क्या नहीं।',
      'Wait karne ke liye thank you. Main aapko batata hoon ki aapki policy mein kya cover hai aur kya nahi.'],
  ]),
  topic('Policy document or receipt', ['policy document', 'policy copy', 'policy bond', 'premium receipt', 'tax certificate', 'पॉलिसी की कॉपी', 'पॉलिसी + कागज़', 'रसीद', 'policy + कॉपी'], [
    ['Sure. I can request a copy to your registered email address. Would that suit you?',
      'जी ज़रूर। मैं उसकी प्रति आपके पंजीकृत ईमेल पर भेजने का अनुरोध कर सकता हूँ। क्या यह ठीक रहेगा?',
      'Ji zaroor. Main uski copy aapke registered email par bhejne ki request daal sakta hoon. Ye theek rahega?'],
  ], [
    ['Thank you for waiting. I have placed the request to your registered email address.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपके पंजीकृत ईमेल के लिए अनुरोध दर्ज कर दिया गया है।',
      'Wait karne ke liye thank you. Aapke registered email ke liye request daal di gayi hai.'],
  ]),
  topic('Policy changes or nominee', ['nominee', 'change + policy', 'change address', 'change + mobile number', 'correction', 'नॉमिनी', 'पता बदल', 'नाम + सुधार', 'नंबर बदल', 'address बदल'], [
    ['Sure, I can guide you. For your safety, a change to your policy needs identity verification.',
      'जी ज़रूर। आपकी सुरक्षा के लिए पॉलिसी में बदलाव से पहले पहचान की पुष्टि ज़रूरी है।',
      'Ji zaroor. Aapki safety ke liye policy mein change se pehle identity verification zaroori hai.'],
  ], [
    ['Thank you for waiting. Let me explain which documents are needed and where to submit them.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको बताता हूँ कि कौन से दस्तावेज़ चाहिए और कहाँ जमा करने हैं।',
      'Wait karne ke liye thank you. Main aapko batata hoon ki kaunse documents chahiye aur kahan jama karne hain.'],
  ]),
  topic('Cancel or surrender a policy', ['surrender', 'cancel + policy', 'close + policy', 'stop + policy', 'free look', 'पॉलिसी + बंद करना', 'पॉलिसी + कैंसल', 'सरेंडर', 'policy + कैंसल', 'policy + बंद करना'], [
    ['I understand. May I know the reason? I would like to help if something went wrong.',
      'मैं समझता हूँ। क्या मैं कारण जान सकता हूँ? कोई दिक्कत हुई हो तो मैं मदद करना चाहूँगा।',
      'Main samajhta hoon. Kya reason jaan sakta hoon? Koi problem hui hai to main help karna chahunga.'],
    ['Before you decide, let me explain what you would lose by closing the policy.',
      'निर्णय लेने से पहले मैं बता दूँ कि पॉलिसी बंद करने पर आप कौन से लाभ खो देंगे।',
      'Decide karne se pehle main bata doon ki policy band karne se aapko kya nuksaan hoga.'],
  ]),
  topic('New policy or quote', ['new policy', 'buy + policy', 'buy + insurance', 'quote', 'health insurance', 'life insurance', 'vehicle insurance', 'नई पॉलिसी', 'बीमा लेना', 'बीमा करवाना', 'insurance लेना'], [
    ['I would be happy to help. What would you like to insure: health, life or a vehicle?',
      'मैं अवश्य मदद करूँगा। आप किसका बीमा कराना चाहते हैं: स्वास्थ्य, जीवन या वाहन?',
      'Ji, main help karta hoon. Aap kiska insurance lena chahte hain: health, life ya vehicle?'],
    ['I will explain the cover, the exclusions and the terms clearly before you decide.',
      'आपके निर्णय से पहले मैं सुरक्षा, अपवाद और शर्तें साफ़-साफ़ समझा दूँगा।',
      'Aapke decide karne se pehle main cover, exclusions aur terms saaf saaf samjha dunga.'],
  ]),
];
