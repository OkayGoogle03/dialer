/**
 * Ready-made replies for a bank's calls, added only when the administrator asks. Each one can be changed or removed.
 *
 * Rules every reply here keeps (and `starterReplies.test.ts` checks the first two):
 * - it promises nothing the bank has not decided: no amounts and no number of days;
 * - it never asks for a PIN, OTP, CVV, password or full card number;
 * - it is polite, and does not say a thing is done before the agent has done it.
 *
 * Words are matched as written, so each topic carries the ways a customer may say it, in English and Hindi. "card + lost" means both
 * words, anywhere in the sentence.
 */
export const STARTER_REPLIES: { topic: string; words: string[]; replies: string[] }[] = [
  {
    topic: 'Fraud or unauthorised transaction',
    words: ['someone + card', 'fraud', 'scam', 'not done by me', 'did not make', "didn't make", 'without my knowledge', 'unauthorised', 'unauthorized', 'someone took', 'hacked', 'shared my OTP', 'फ्रॉड', 'धोखा', 'मैंने नहीं किया', 'बिना मेरी जानकारी', 'मेरी जानकारी के बिना', 'someone + using', 'somebody + using', 'never did', 'never made', 'किसी ने + पैसे', 'took money', 'money + taken', "don't recognise", "don't recognize", 'not recognise', 'not recognize', "didn't do", 'did not do', 'authorize', 'authorise', 'not mine', 'compromised', 'dispute', "withdrawal + didn't", "withdrew + didn't", 'withdrawal + not mine', 'withdrawal + unsure', 'odd + withdrawal', 'strange', 'suspicious', 'not made by me', "don't think I made", 'stole my money', 'money + stolen', 'removed money', 'wallet + withdrawing', 'direct debit + not', 'unknown + debit'],
    replies: [
      'I am very sorry this has happened. May I first help you block the card or account, so that nothing more can be taken?',
      'Thank you for telling us quickly. I will register this as a disputed transaction and share the reference number with you.',
      'Please also report it on the cyber crime helpline 1930 as soon as possible. And please do not share any OTP or PIN with anyone.',
      'मुझे बहुत खेद है कि आपके साथ ऐसा हुआ। क्या मैं पहले आपका कार्ड या खाता ब्लॉक करने में मदद करूँ?',
      'कृपया 1930 साइबर हेल्पलाइन पर भी जल्द से जल्द शिकायत करें, और किसी को भी OTP या PIN न बताएँ।',
    ],
  },
  {
    topic: 'Block a lost or stolen card',
    words: ['stolen', 'card is missing', 'ब्लॉक कर', 'कार्ड खो', 'कार्ड गुम', 'कार्ड चोरी', 'block + card', 'card + block', 'card + lost', 'lost + card', 'card + swallowed', 'card + stuck', 'कार्ड + फंस', 'कार्ड + बंद कर', 'कार्ड + ब्लॉक', 'card + band', 'card + dropped', 'purse + card', 'wallet + card', 'freeze + card', 'missing + card', 'cannot find + card', 'stole + card', 'stole + cards'],
    replies: [
      'I am sorry to hear that. I will help you block the card right away. May I verify your identity first?',
      'Once the card is blocked it cannot be used. Would you like me to request a replacement card as well?',
      'Please do not tell me your PIN or CVV. I do not need them to block the card.',
      'चिंता न करें, मैं आपका कार्ड तुरंत ब्लॉक करने में मदद करता हूँ। कृपया पहले पहचान वेरिफाई करने दीजिए।',
    ],
  },
  {
    topic: 'New card, activation or card PIN',
    words: ['new card', 'replacement card', 'card not received', 'activate my card', 'card activation', 'generate PIN', 'PIN generation', 'new PIN', 'change my PIN', 'forgot my PIN', 'नया कार्ड', 'कार्ड नहीं आया', 'कार्ड चालू', 'पिन बनाना', 'नया पिन', 'पिन भूल', 'card + not arrived', 'card + activate', 'कार्ड + नहीं आया', 'card + expired', 'card + renew', 'order + card', 'physical card', 'second card', 'link + card', 'card + delivery', 'card + arrive', 'card + expires', 'card + expiring', 'card PIN', 'my PIN', 'unblock', 'activating', 'track + card'],
    replies: [
      'Sure, I would be glad to help. You can set the PIN yourself in the mobile app or at our ATM, and I can guide you through the steps.',
      'Let me check the status of your card. May I verify your identity first?',
      'For your safety, please never tell your PIN to anyone, including bank staff.',
      'जी ज़रूर। PIN आप खुद मोबाइल ऐप या ATM से बना सकते हैं, मैं आपको तरीका बता देता हूँ।',
    ],
  },
  {
    topic: 'PIN, OTP or CVV safety',
    words: ['PIN', 'OTP', 'CVV', 'पिन', 'ओटीपी'],
    replies: [
      'For your safety, please do not tell me your PIN, OTP or CVV. We will never ask you for them.',
      'If anyone has asked you for an OTP over a call or message, please do not share it, and let me know right away.',
      'आपकी सुरक्षा के लिए कृपया अपना PIN, OTP या CVV मुझे न बताएँ। बैंक कभी ये नहीं माँगता।',
    ],
  },
  {
    topic: 'Net banking or app login',
    words: ['net banking', 'netbanking', 'internet banking', 'mobile banking', 'password', 'login', 'log in', 'user ID', 'app is not working', 'cannot sign in', 'नेट बैंकिंग', 'मोबाइल बैंकिंग', 'पासवर्ड', 'लॉगिन', 'लॉग इन', 'ऐप नहीं चल', 'unable + app', 'unable + application', 'app + not opening', 'app + not working', 'app + crashing', 'app + crashes', 'app + open', 'ऐप + नहीं खुल', 'ऐप + खुल नहीं', 'passcode'],
    replies: [
      'I am sorry you are having trouble signing in. May I know what message you see on the screen?',
      'You can reset the password using the "Forgot password" option. I can stay with you while you do it.',
      'Please type your password only on your own device, and do not tell it to me.',
      'आपको हुई परेशानी के लिए खेद है। स्क्रीन पर क्या मैसेज दिख रहा है?',
    ],
  },
  {
    topic: 'UPI or money transfer failed',
    words: ['UPI', 'transaction failed', 'payment failed', 'transfer failed', 'NEFT', 'IMPS', 'RTGS', 'money not received', 'not credited', 'यूपीआई', 'पेमेंट फेल', 'ट्रांज़ैक्शन फेल', 'ट्रांजेक्शन फेल', 'पैसे नहीं पहुँचे', 'पैसे नहीं पहुंचे', 'क्रेडिट नहीं हुआ', 'गलत खाते', 'wrong + person', 'wrong + transferred', 'पैसे + मिले नहीं', 'paid + twice', 'पैसे + वापस नहीं', 'my transfer', 'a transfer', 'bank transfer', 'transferred', 'transfer + pending', 'payment + pending', 'beneficiary', 'send money', 'salary', 'पेंडिंग'],
    replies: [
      'I understand your concern. Could you please tell me the date, the amount and the reference number of the transaction?',
      'Let me check the status of this transaction for you. It will take a moment.',
      'If the amount was debited and has not reached the other account, I will register a complaint and give you the reference number.',
      'मैं आपकी चिंता समझता हूँ। कृपया ट्रांज़ैक्शन की तारीख, रकम और रेफरेंस नंबर बताइए।',
    ],
  },
  {
    topic: 'ATM cash not received',
    words: ['ATM', 'cash not received', 'cash did not come', "cash didn't come", 'no cash', 'cash not dispensed', 'did not get cash', "didn't get the cash", 'एटीएम', 'पैसे नहीं निकले', 'कैश नहीं', 'पैसा नहीं निकला', 'ATM + cash', 'not give cash', 'machine + money', 'nothing came out', 'less money', 'did not receive + cash', "didn't receive + cash", 'got less'],
    replies: [
      'I am sorry for the trouble. Could you please tell me the date, time, amount and location of the ATM?',
      'I will register a complaint for the amount debited and share the reference number with you.',
      'Please keep the transaction slip or SMS with you until this is settled.',
      'आपको हुई असुविधा के लिए खेद है। कृपया ATM की जगह, तारीख, समय और रकम बताइए।',
    ],
  },
  {
    topic: 'Refund',
    words: ['refund', 'money back', 'return my money', 'reversal', 'रिफंड', 'पैसे वापस', 'पैसा वापस', 'refunded', 'cancel + payment'],
    replies: [
      'I understand. May I check the payment details first? Could you please tell me the date of the transaction?',
      'Let me check whether a reversal is already in process, and I will tell you what I find.',
      'मैं समझ सकता हूँ। पहले मैं आपका ट्रांज़ैक्शन चेक कर लेता हूँ। पेमेंट किस तारीख को हुआ था?',
    ],
  },
  {
    topic: 'Charges or deductions',
    words: ['charges', 'charge', 'fee', 'penalty', 'deducted', 'minimum balance', 'money was cut', 'चार्ज', 'पेनल्टी', 'पैसे कट', 'पैसा कट', 'कट गए', 'कट गया', 'न्यूनतम बैलेंस', 'money + missing', 'rupees + missing', 'amount + missing', 'paisa + kat', 'charged', 'fees', 'extra fee'],
    replies: [
      'I understand why you would like to know. Let me check which charge this is and why it was applied.',
      'Could you please tell me the date and amount shown in your statement?',
      'If this charge was applied by mistake, I will raise a request to have it reviewed.',
      'मैं देखता हूँ कि यह चार्ज किस कारण लगा है। कृपया तारीख और रकम बता दीजिए।',
    ],
  },
  {
    topic: 'Account balance',
    words: ['balance', 'account balance', 'how much money', 'बैलेंस', 'अकाउंट बैलेंस', 'कितने पैसे', 'कितना पैसा', 'कितना + बचा', 'balance + kitna'],
    replies: [
      'Certainly. May I verify your identity first, and then I will tell you the balance?',
      'You can also check your balance any time in the mobile app, or through SMS or missed call banking.',
      'जी ज़रूर। पहले मैं आपकी पहचान वेरिफाई करता हूँ, फिर बैलेंस बताता हूँ।',
    ],
  },
  {
    topic: 'Statement or passbook',
    words: ['statement', 'mini statement', 'passbook', 'last transactions', 'interest certificate', 'स्टेटमेंट', 'पासबुक', 'पिछले ट्रांज़ैक्शन', 'last + transactions'],
    replies: [
      'Sure. For which dates would you like the statement?',
      'I can request the statement to your registered email address. Would that suit you?',
      'जी ज़रूर। आपको किन तारीखों का स्टेटमेंट चाहिए?',
    ],
  },
  {
    topic: 'Loan or EMI',
    words: ['loan', 'EMI', 'interest rate', 'foreclose', 'foreclosure', 'prepayment', 'instalment', 'installment', 'लोन', 'ईएमआई', 'किस्त', 'ब्याज दर', 'EMI + deducted'],
    replies: [
      'I would be happy to help with your loan. May I have the loan type, and verify your identity?',
      'Let me check the EMI details on your loan account for you.',
      'I will share the exact figures from your account, so that you have the correct information.',
      'जी, मैं आपके लोन में मदद करता हूँ। लोन किस प्रकार का है?',
    ],
  },
  {
    topic: 'Credit card bill or limit',
    words: ['credit card bill', 'card bill', 'due date', 'minimum due', 'credit limit', 'increase my limit', 'late fee', 'क्रेडिट कार्ड का बिल', 'कार्ड का बिल', 'क्रेडिट लिमिट', 'ड्यू डेट'],
    replies: [
      'Certainly. Let me check the bill amount and due date on your card.',
      'Paying the full amount by the due date helps you avoid interest and late charges.',
      'जी, मैं आपके कार्ड का बिल और आखिरी तारीख चेक करता हूँ।',
    ],
  },
  {
    topic: 'Cheque or cheque book',
    words: ['cheque', 'cheque book', 'chequebook', 'cheque bounce', 'stop payment', 'चेक बुक', 'चेकबुक', 'चेक बाउंस'],
    replies: [
      'Sure. Would you like a new cheque book, the status of a cheque, or to stop a payment?',
      'Could you please tell me the cheque number, so that I can check its status?',
      'जी, क्या आपको नई चेक बुक चाहिए, चेक का स्टेटस जानना है, या पेमेंट रोकना है?',
    ],
  },
  {
    topic: 'KYC, Aadhaar or PAN',
    words: ['KYC', 'Aadhaar', 'Aadhar', 'PAN card', 'link my PAN', 'केवाईसी', 'आधार', 'पैन कार्ड', 'identity', 'verify + ID', 'verification', 'source of funds'],
    replies: [
      'Let me check the KYC status on your account.',
      'If any document is pending, I will tell you which one it is and how to submit it safely.',
      'Please submit documents only at the branch or through our official app or website.',
      'मैं आपका KYC स्टेटस चेक करता हूँ। कृपया थोड़ा इंतज़ार कीजिए।',
    ],
  },
  {
    topic: 'Change details or nominee',
    words: ['change my number', 'change my mobile', 'mobile number', 'change address', 'change my address', 'address change', 'email ID', 'update my email', 'मोबाइल नंबर', 'नंबर बदल', 'पता बदल', 'ईमेल', 'nominee', 'shifted', 'new address', 'new house', 'पता बदलवाना', 'पता + बदल', 'नंबर + बदल', 'my details', 'update + details', 'change + name', 'I moved', 'current address'],
    replies: [
      'Sure, I can guide you. For your safety, a change to your account details needs identity verification.',
      'I will tell you which documents are needed and where you can submit the request.',
      'जी, आपकी सुरक्षा के लिए इस बदलाव में पहचान वेरिफिकेशन ज़रूरी है। मैं आपको तरीका बताता हूँ।',
    ],
  },
  {
    topic: 'Account frozen or inactive',
    words: ['account is blocked', 'account blocked', 'account is frozen', 'account frozen', 'freeze', 'dormant', 'inactive', 'अकाउंट ब्लॉक', 'खाता ब्लॉक', 'अकाउंट फ्रीज', 'खाता बंद हो'],
    replies: [
      'I am sorry for the inconvenience. Let me check why the account is restricted. May I verify your identity first?',
      'Once I know the reason, I will explain what is needed to make the account active again.',
      'असुविधा के लिए खेद है। मैं देखता हूँ कि खाता क्यों रोका गया है।',
    ],
  },
  {
    topic: 'Open or close an account',
    words: ['open an account', 'open a new account', 'new account', 'close my account', 'account closure', 'close the account', 'खाता खोल', 'अकाउंट खोल', 'खाता बंद करना', 'अकाउंट बंद करना', 'delete + account', 'get rid of + account', 'remove my account', 'delete my account'],
    replies: [
      'Certainly. Which type of account are you interested in?',
      'If you are thinking of closing your account, may I know the reason? I would like to help if something went wrong.',
      'जी ज़रूर। आप किस प्रकार के खाते के बारे में जानना चाहते हैं?',
    ],
  },
  {
    topic: 'Fixed or recurring deposit',
    words: ['fixed deposit', 'FD', 'recurring deposit', 'RD', 'maturity', 'एफडी', 'फिक्स्ड डिपॉज़िट', 'फिक्स्ड डिपॉजिट'],
    replies: [
      'Sure. Are you asking about a new deposit, or one you already have with us?',
      'I will check the current rate and terms and share the correct details with you.',
      'जी, आप नई FD के बारे में पूछ रहे हैं या पहले से चल रही FD के बारे में?',
    ],
  },
  {
    topic: 'Branch, IFSC or timings',
    words: ['branch', 'IFSC', 'timings', 'bank holiday', 'nearest ATM', 'ब्रांच', 'आईएफएससी'],
    replies: [
      'Certainly. May I know your city or area?',
      'Let me check that for you, so that you get the correct details.',
      'जी, कृपया अपना शहर या इलाका बताइए।',
    ],
  },
  {
    topic: 'Complaint or service problem',
    words: ['complaint', 'problem', 'issue', 'not working', 'not resolved', 'not solved', 'ombudsman', 'शिकायत', 'समस्या', 'दिक्कत', 'प्रॉब्लम', 'परेशानी'],
    replies: [
      'I am sorry for the trouble you have had. Could you please tell me what happened, and since when?',
      'I will register your complaint and share the reference number, so that you can follow it up.',
      'If you already have a complaint number, please share it and I will check where it stands.',
      'आपको हुई परेशानी के लिए खेद है। कृपया बताइए क्या हुआ और कब से।',
    ],
  },
  {
    topic: 'Unhappy or upset customer',
    words: ['angry', 'frustrated', 'worst', 'useless', 'very bad', 'poor service', 'how many times', 'fed up', 'बेकार', 'खराब सर्विस', 'बार बार', 'बार-बार', 'कितनी बार', 'तंग आ', 'never + solve', 'nobody + help', 'no one + help', 'कुछ करते ही नहीं'],
    replies: [
      'I completely understand how frustrating this is, and I am sorry. I will do my best to help you now.',
      'Thank you for your patience. Let me take this up properly so that you do not have to repeat yourself.',
      'आपकी नाराज़गी बिल्कुल समझ सकता हूँ, और मुझे खेद है। मैं अभी आपकी पूरी मदद करने की कोशिश करता हूँ।',
    ],
  },
  {
    topic: 'Wants a manager or another person',
    words: ['manager', 'supervisor', 'senior', 'someone else', 'real person', 'IVR', 'मैनेजर', 'सीनियर', 'किसी और से'],
    replies: [
      'Certainly. May I take a short note of the matter first, so that my senior has the full details?',
      'I understand. I will arrange for a senior colleague to help you. May I put you on a short hold?',
      'जी ज़रूर। पहले मैं आपकी बात नोट कर लूँ, ताकि सीनियर को पूरी जानकारी मिले।',
    ],
  },
  {
    topic: 'Did not follow, or prefers another language',
    words: ['repeat', "didn't understand", 'did not understand', 'say that again', 'speak in Hindi', 'speak in English', 'can you speak', 'समझ नहीं', 'फिर से बताइए', 'दोबारा बताइए', 'हिंदी में'],
    replies: [
      'Of course. I will explain it again, slowly.',
      'Would you prefer to continue in Hindi or in English?',
      'जी बिल्कुल, मैं दोबारा आराम से समझाता हूँ।',
    ],
  },
  {
    topic: 'Busy, call later',
    words: ['busy', 'call later', 'call me later', 'call back', 'not a good time', 'बाद में', 'बिज़ी', 'बिजी', 'driving', 'गाड़ी चला'],
    replies: [
      'No problem at all. What time would suit you for a call back?',
      'कोई बात नहीं। आपको किस समय कॉल करना ठीक रहेगा?',
    ],
  },
  {
    topic: 'End of the call',
    words: ['that is all', "that's all", 'nothing else', 'no other question', 'बस इतना ही', 'और कुछ नहीं', 'बस यही'],
    replies: [
      'Thank you for calling. Is there anything else I may help you with?',
      'Thank you for your time. Have a pleasant day.',
      'कॉल करने के लिए धन्यवाद। आपका दिन शुभ हो।',
    ],
  },
  {
    topic: 'Card or payment declined, or card not working',
    words: ['declined', 'decline', 'rejected', 'card + not working', "card + doesn't work", 'card + stopped working', 'broke my card', 'card is broken', 'contactless', 'tap and pay', 'डिक्लाइन', 'कार्ड + नहीं चल', 'पेमेंट + नहीं हो'],
    replies: [
      'I am sorry for the inconvenience. May I verify your identity, and then check why it was declined?',
      'Could you please tell me where you tried to use it, and what message you saw?',
      'Please do not tell me your PIN or CVV. I do not need them to check this.',
      'असुविधा के लिए खेद है। मैं देखता हूँ कि यह क्यों डिक्लाइन हुआ।',
    ],
  },
  {
    topic: 'Cash or cheque deposit not showing',
    words: ['cash deposit', 'cheque deposit', 'deposited', 'deposit + not', 'deposit + pending', 'where is my deposit', 'कैश जमा', 'चेक जमा', 'जमा किया', 'जमा किए'],
    replies: [
      'I understand your concern. Could you please tell me the date, the amount and where you made the deposit?',
      'Please keep the deposit slip with you. May I have the details from it, so that I can trace it?',
      'मैं आपकी चिंता समझता हूँ। कृपया जमा करने की तारीख, रकम और जगह बताइए।',
    ],
  },
  {
    topic: 'Cash withdrawal or ATM use',
    words: ['withdraw', 'withdrawal', 'withdrawing', 'withdrawl', 'which ATM', 'ATMs', 'कैश निकाल', 'पैसे निकालना'],
    replies: [
      'Sure, I will check that for you. Are you asking about a particular withdrawal, or about where and how much you can withdraw?',
      'Could you please tell me the date, the amount and the ATM, so that I can look into it?',
      'जी, क्या आप किसी खास निकासी के बारे में पूछ रहे हैं, या निकासी की सीमा के बारे में?',
    ],
  },
  {
    topic: 'Lost or stolen phone',
    words: ['lost + phone', 'phone + stolen', 'stolen + phone', 'lost my mobile', 'mobile + stolen', 'फोन खो', 'फोन चोरी', 'मोबाइल खो', 'मोबाइल चोरी', 'left + phone', 'forgot + phone', "can't find + phone", 'mugged', 'left + smartphone', 'phone + not with me'],
    replies: [
      'I am sorry to hear that. For your safety, may I help you block mobile banking and UPI on that phone right away?',
      'Please also ask your mobile operator to block the SIM, so that no one can receive your messages.',
      'मुझे खेद है। आपकी सुरक्षा के लिए क्या मैं उस फोन पर मोबाइल बैंकिंग और UPI बंद करने में मदद करूँ?',
    ],
  },
  {
    topic: 'Any other question',
    words: [],
    replies: [
      'Sure, let me check that for you. May I put you on a short hold?',
      'Could you please tell me a little more, so that I can give you the right answer?',
      'जी, मैं यह चेक करके बताता हूँ। कृपया लाइन पर बने रहिए।',
    ],
  },
];
