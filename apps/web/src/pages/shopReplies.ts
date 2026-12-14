import { readyTopic as topic } from './readyTopic';

/** Ready-made replies for an online shop's calls. Same rules as the bank's: no amounts, no number of days, no secrets asked for. */
export const SHOP_REPLIES = [
  topic('Order status', ['where is my order', 'order status', 'track + order', 'when + order', 'when + delivery', 'order + not arrived', 'order + delayed', 'order + late', 'not delivered', 'ऑर्डर कब', 'ऑर्डर + नहीं आया', 'ऑर्डर + कहाँ', 'डिलीवरी कब', 'order कब', 'order + नहीं आया', 'order + कहाँ'], [
    ['Let me check your order. Could you please tell me the order number?',
      'मैं आपका सामान कहाँ पहुँचा है, यह देखता हूँ। कृपया ऑर्डर संख्या बताइए।',
      'Main aapka order check karta hoon. Order number bataiye.'],
  ], [
    ['Thank you for waiting. Your order is on the way. Let me tell you the expected delivery date shown.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपका सामान रास्ते में है। मैं आपको पहुँचने की अनुमानित तारीख बताता हूँ।',
      'Wait karne ke liye thank you. Aapka order raaste mein hai. Main aapko expected delivery date batata hoon.'],
    ['Thank you for waiting. Your order is delayed, and I am sorry. I will raise it with the delivery team.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपका सामान पहुँचने में देर हो रही है, इसके लिए खेद है। मैं वितरण दल को सूचित करता हूँ।',
      'Wait karne ke liye thank you. Aapka order late ho gaya hai, sorry. Main delivery team ko inform karta hoon.'],
  ]),
  topic('Marked delivered but not received', ['delivered + not received', 'shows delivered', 'showing delivered', 'marked delivered', "delivered + didn't get", 'डिलीवर + नहीं मिला', 'डिलीवर दिखा', 'delivered + नहीं मिला'], [
    ['I am sorry about this. Please check with your neighbours or security, while I check the delivery record.',
      'इसके लिए खेद है। कृपया पड़ोसी या सुरक्षा कर्मी से पूछ लीजिए, तब तक मैं वितरण का विवरण देखता हूँ।',
      'Iske liye sorry. Aap neighbours ya security se pooch lijiye, tab tak main delivery record check karta hoon.'],
  ], [
    ['Thank you for waiting. I have raised a delivery dispute. Please note the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैंने वितरण की शिकायत दर्ज कर दी है। कृपया संदर्भ संख्या लिख लीजिए।',
      'Wait karne ke liye thank you. Maine delivery complaint register kar di hai. Reference number note kar lijiye.'],
  ]),
  topic('Damaged, wrong or missing item', ['damaged', 'broken', 'defective', 'wrong item', 'wrong product', 'missing item', 'item + missing', 'not working', 'used product', 'fake', 'टूटा', 'खराब', 'गलत सामान', 'सामान + गायब', 'नकली', 'product खराब', 'गलत product'], [
    ['I am very sorry you received it like this. Could you please tell me the order number and what is wrong?',
      'आपको ऐसा सामान मिला, इसके लिए बहुत खेद है। कृपया ऑर्डर संख्या और समस्या बताइए।',
      'Aapko aisa product mila, iske liye sorry. Order number aur problem bataiye.'],
    ['Please keep the item and its packaging, and share photos through the app.',
      'कृपया सामान और उसकी पैकिंग संभाल कर रखें, और ऐप से तस्वीरें भेज दें।',
      'Product aur uski packing sambhal kar rakhiye, aur app se photos bhej dijiye.'],
  ], [
    ['Thank you for waiting. I have placed a replacement request. Please note the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैंने सामान बदलने का अनुरोध दर्ज कर दिया है। कृपया संदर्भ संख्या लिख लीजिए।',
      'Wait karne ke liye thank you. Maine replacement ki request daal di hai. Reference number note kar lijiye.'],
  ]),
  topic('Return or exchange', ['return', 'exchange', 'replacement', 'send it back', 'size + issue', 'does not fit', "doesn't fit", 'वापस करना', 'लौटाना', 'बदलना', 'return करना', 'exchange करना'], [
    ['Sure. Let me check whether this item can still be returned or exchanged.',
      'जी ज़रूर। मैं देखता हूँ कि यह सामान अब भी लौटाया या बदला जा सकता है या नहीं।',
      'Ji zaroor. Main check karta hoon ki ye product return ya exchange ho sakta hai ya nahi.'],
  ], [
    ['Thank you for waiting. I have placed the return request. Please keep the item ready with its packaging.',
      'प्रतीक्षा करने के लिए धन्यवाद। लौटाने का अनुरोध दर्ज हो गया है। कृपया सामान पैकिंग के साथ तैयार रखें।',
      'Wait karne ke liye thank you. Return ki request daal di hai. Product ko packing ke saath ready rakhiye.'],
    ['Thank you for waiting. I am sorry, this item cannot be returned. Let me explain why.',
      'प्रतीक्षा करने के लिए धन्यवाद। खेद है, यह सामान लौटाया नहीं जा सकता। मैं कारण बताता हूँ।',
      'Wait karne ke liye thank you. Sorry, ye product return nahi ho sakta. Main aapko reason batata hoon.'],
  ]),
  topic('Order refund', ['refund + order', 'refund + return', 'returned + refund', 'order + money back', 'cancelled + refund', 'ऑर्डर + रिफंड', 'ऑर्डर + पैसे वापस', 'order + रिफंड', 'order + पैसे वापस', 'return + पैसे'], [
    ['Let me check the refund for your order. Could you please tell me the order number?',
      'मैं आपकी राशि वापसी की स्थिति देखता हूँ। कृपया ऑर्डर संख्या बताइए।',
      'Main aapke refund ka status check karta hoon. Order number bataiye.'],
  ], [
    ['Thank you for waiting. The refund has been started to your original payment method.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपके भुगतान के उसी माध्यम में राशि वापसी शुरू कर दी गई है।',
      'Wait karne ke liye thank you. Aapka refund usi payment method mein start ho gaya hai.'],
    ['Thank you for waiting. I do not see a refund yet, so I will raise a request and give you the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। अभी राशि वापसी दिखाई नहीं दे रही, इसलिए मैं अनुरोध दर्ज करके संदर्भ संख्या देता हूँ।',
      'Wait karne ke liye thank you. Abhi refund nahi dikh raha, isliye main request raise karke reference number deta hoon.'],
  ]),
  topic('Cancel an order', ['cancel + order', 'cancel my order', 'do not want + order', "don't want + order", 'ऑर्डर + कैंसल', 'ऑर्डर + रद्द', 'order + कैंसल', 'order cancel'], [
    ['Sure. May I have the order number? Let me check whether it can still be cancelled.',
      'जी ज़रूर। ऑर्डर संख्या बताइए, मैं देखता हूँ कि इसे अब रद्द किया जा सकता है या नहीं।',
      'Ji zaroor. Order number bataiye, main check karta hoon ki ye cancel ho sakta hai ya nahi.'],
  ], [
    ['Thank you for waiting. Your order has been cancelled.',
      'प्रतीक्षा करने के लिए धन्यवाद। आपका ऑर्डर रद्द कर दिया गया है।',
      'Wait karne ke liye thank you. Aapka order cancel ho gaya hai.'],
    ['Thank you for waiting. The order has already been shipped. You can refuse it at delivery or return it later.',
      'प्रतीक्षा करने के लिए धन्यवाद। सामान भेजा जा चुका है। आप पहुँचने पर लेने से मना कर सकते हैं या बाद में लौटा सकते हैं।',
      'Wait karne ke liye thank you. Order ship ho chuka hai. Aap delivery par mana kar sakte hain ya baad mein return kar sakte hain.'],
  ]),
  topic('Change delivery address or time', ['change + address', 'wrong address', 'change + delivery', 'reschedule', 'deliver later', 'पता बदल', 'गलत पता', 'address बदल', 'delivery + बदल'], [
    ['Sure. Let me check whether the delivery details can still be changed. May I verify your identity first?',
      'जी ज़रूर। मैं देखता हूँ कि पहुँचाने का पता या समय अब बदला जा सकता है या नहीं। पहले आपकी पहचान की पुष्टि कर लूँ?',
      'Ji zaroor. Main check karta hoon ki delivery details change ho sakti hain ya nahi. Pehle aapki identity verify kar loon?'],
  ], [
    ['Thank you for waiting. I have updated the delivery request. Please check the details in the app.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैंने अनुरोध दर्ज कर दिया है। कृपया ऐप में विवरण देख लीजिए।',
      'Wait karne ke liye thank you. Maine delivery request update kar di hai. App mein details check kar lijiye.'],
  ]),
  topic('Payment taken but no order', ['payment + no order', 'deducted + order', 'paid + order not', 'money deducted + order', 'order not placed', 'charged twice', 'paid twice', 'पैसे कट + ऑर्डर', 'दो बार + पैसे', 'पैसे कट + order', 'payment + order नहीं'], [
    ['I understand your concern. Could you please tell me the date, the amount and the payment reference?',
      'मैं आपकी चिंता समझता हूँ। कृपया भुगतान की तारीख, राशि और संदर्भ संख्या बताइए।',
      'Main aapki problem samajhta hoon. Payment ki date, amount aur reference number bataiye.'],
    ['Please do not tell me your PIN, OTP or CVV. I do not need them.',
      'कृपया मुझे अपना पिन, ओटीपी या सीवीवी न बताएँ। उनकी ज़रूरत नहीं है।',
      'Apna PIN, OTP ya CVV mujhe mat bataiye. Unki zaroorat nahi hai.'],
  ], [
    ['Thank you for waiting. No order was created, so I will raise a request for the amount and give you the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। कोई ऑर्डर नहीं बना है, इसलिए मैं राशि के लिए अनुरोध दर्ज करके संदर्भ संख्या देता हूँ।',
      'Wait karne ke liye thank you. Order nahi bana hai, isliye main amount ke liye request daal kar reference number deta hoon.'],
  ]),
  topic('Offer, coupon or cashback', ['coupon', 'offer', 'discount', 'cashback', 'promo code', 'कूपन', 'ऑफर', 'छूट', 'कैशबैक', 'coupon + नहीं'], [
    ['Let me check that offer and its terms for you.',
      'मैं उस छूट और उसकी शर्तें देखकर बताता हूँ।',
      'Main us offer aur uski terms check karke batata hoon.'],
  ], [
    ['Thank you for waiting. Let me explain why the offer applied or did not apply to your order.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैं आपको बताता हूँ कि आपके ऑर्डर पर यह छूट क्यों लगी या नहीं लगी।',
      'Wait karne ke liye thank you. Main aapko batata hoon ki aapke order par offer kyun laga ya nahi laga.'],
  ]),
  topic('Warranty, installation or repair', ['warranty', 'installation', 'install', 'repair', 'service centre', 'service center', 'technician', 'वारंटी', 'इंस्टॉल', 'मरम्मत', 'installation + कब'], [
    ['Sure. Could you please tell me the order number and the product you need help with?',
      'जी ज़रूर। कृपया ऑर्डर संख्या और सामान का नाम बताइए।',
      'Ji zaroor. Order number aur product ka naam bataiye.'],
  ], [
    ['Thank you for waiting. I have placed a service request. Please note the reference number.',
      'प्रतीक्षा करने के लिए धन्यवाद। मैंने सेवा का अनुरोध दर्ज कर दिया है। कृपया संदर्भ संख्या लिख लीजिए।',
      'Wait karne ke liye thank you. Maine service request daal di hai. Reference number note kar lijiye.'],
  ]),
  topic('Account or login', ['login', 'log in', 'sign in', 'password', 'my account', 'लॉगिन', 'पासवर्ड', 'login नहीं'], [
    ['I am sorry you are having trouble. May I know what message you see on the screen?',
      'आपको हुई परेशानी के लिए खेद है। स्क्रीन पर क्या संदेश दिखाई दे रहा है?',
      'Aapko hui problem ke liye sorry. Screen par kya message aa raha hai?'],
    ['Please type your password only on your own device, and do not tell it to me.',
      'कृपया पासवर्ड केवल अपने फ़ोन या कंप्यूटर पर ही डालें, मुझे न बताएँ।',
      'Password sirf apne phone ya computer par type kijiye, mujhe mat bataiye.'],
  ]),
];
