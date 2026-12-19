/**
 * Hindi for the English text used on screen. The English text is the key; a missing key shows English.
 * This is a first translation made without a native reviewer: it must be checked before it is relied on.
 */
export const hi: Record<string, string> = {
  // menu
  'Dashboard': 'डैशबोर्ड', 'Calling': 'कॉलिंग', 'Monitoring': 'निगरानी', 'CRM': 'सीआरएम', 'Campaigns': 'अभियान', 'Reports': 'रिपोर्ट',
  'Telephony': 'टेलीफ़ोनी', 'Administration': 'प्रशासन', 'Download App': 'ऐप डाउनलोड करें', 'Overview': 'सारांश', 'Tenants': 'कंपनियाँ',
  'Agent Console': 'एजेंट कंसोल', 'Softphone': 'सॉफ़्टफ़ोन', 'Call History': 'कॉल इतिहास', 'Chats': 'चैट', 'Live Calls': 'लाइव कॉल',
  'Call Lists': 'कॉल सूचियाँ', 'Supervisor Console': 'सुपरवाइज़र कंसोल', 'Wallboard': 'वॉलबोर्ड', 'Quality': 'गुणवत्ता',
  'Leads': 'लीड', 'Callbacks': 'कॉलबैक', 'Do Not Call': 'कॉल न करें', 'Consent': 'सहमति', 'Call Outcomes': 'कॉल परिणाम', 'Skills': 'कौशल',
  'Agent Performance': 'एजेंट प्रदर्शन', 'Team Performance': 'टीम प्रदर्शन', 'Productivity': 'उत्पादकता', 'Login and Logout': 'लॉगिन और लॉगआउट',
  'Breaks': 'ब्रेक', 'Call Detail': 'कॉल विवरण', 'Calls by Hour': 'घंटे के अनुसार कॉल', 'Campaign Performance': 'अभियान प्रदर्शन',
  'Call Servers': 'कॉल सर्वर', 'SIP Accounts': 'एसआईपी खाते', 'Dial Prefixes': 'डायल प्रीफ़िक्स', 'Caller ID': 'कॉलर आईडी',
  'Users': 'उपयोगकर्ता', 'Teams': 'टीमें', 'Roles': 'भूमिकाएँ', 'Integrations': 'इंटीग्रेशन', 'Alert Phrases': 'चेतावनी वाक्यांश',
  'Suggested Replies': 'सुझाए गए जवाब', 'Web Chat': 'वेब चैट', 'Security': 'सुरक्षा', 'Branding': 'ब्रांडिंग',
  // top bar
  'Jump to a screen…': 'किसी स्क्रीन पर जाएँ…', 'Jump to a screen': 'किसी स्क्रीन पर जाएँ', 'Welcome': 'स्वागत है', 'Notifications': 'सूचनाएँ',
  'Account menu': 'खाता मेनू', 'No new notifications.': 'कोई नई सूचना नहीं।', 'View profile': 'प्रोफ़ाइल देखें', 'Sign out': 'साइन आउट',
  // dashboard
  'Call results': 'कॉल के परिणाम', 'Calling setup': 'कॉलिंग सेटअप', 'Latest calls': 'ताज़ा कॉल', 'My recent calls': 'मेरी हाल की कॉल',
  'Live agents': 'लाइव एजेंट', 'Last 24 hours': 'पिछले 24 घंटे', 'People': 'लोग', 'Close': 'बंद करें', 'Customise': 'अनुकूलित करें',
  'Your access': 'आपकी पहुँच', 'Loading…': 'लोड हो रहा है…',
  'An active call server with its SIP address (IP or host)': 'सक्रिय कॉल सर्वर, उसके एसआईपी पते (आईपी या होस्ट) के साथ',
  '{n} servers': '{n} सर्वर', 'SIP accounts for your agents': 'आपके एजेंटों के लिए एसआईपी खाते', 'Visible to administrators': 'प्रशासकों को दिखता है',
  '{n} accounts': '{n} खाते', 'A call list (Excel with call server IP, SIP ID, password, prefix, numbers)': 'एक कॉल सूची (एक्सेल, जिसमें कॉल सर्वर आईपी, एसआईपी आईडी, पासवर्ड, प्रीफ़िक्स, नंबर हों)',
  '{n} lists': '{n} सूचियाँ', 'Setup is complete: agents can register their Softphone and dial.': 'सेटअप पूरा है: एजेंट अपना सॉफ़्टफ़ोन रजिस्टर करके डायल कर सकते हैं।',
  'done': 'हो गया', 'to do': 'करना है', 'View': 'देखें', 'Set up': 'सेटअप करें', 'Ask an administrator': 'प्रशासक से पूछें',
  'Open softphone': 'सॉफ़्टफ़ोन खोलें', 'No calls yet.': 'अभी कोई कॉल नहीं।', 'Started': 'शुरू', 'Dialled': 'डायल किया', 'Status': 'स्थिति',
  'Calls placed': 'की गई कॉल', 'Failed or uncertain': 'विफल या अनिश्चित', 'Process': 'प्रक्रिया', 'Calls': 'कॉल',
  'users in your company': 'उपयोगकर्ता आपकी कंपनी में', 'Nobody is logged in to the Agent Console.': 'एजेंट कंसोल में कोई लॉग इन नहीं है।',
  '{w} working · {a} available · {c} on calls · {b} on break': '{w} काम पर · {a} उपलब्ध · {c} कॉल पर · {b} ब्रेक पर', 'since': 'से',
  'completed': 'पूरी हुई', 'failed': 'विफल', 'initiated': 'शुरू हुई', 'ringing': 'घंटी बज रही है', 'answered': 'उठाई गई', 'uncertain': 'अनिश्चित',
  'Tenant Admin': 'कंपनी प्रशासक', 'Supervisor': 'सुपरवाइज़र', 'Team Leader': 'टीम लीडर', 'Agent': 'एजेंट', 'Auditor': 'ऑडिटर', 'Billing Admin': 'बिलिंग प्रशासक',
  'Available': 'उपलब्ध', 'Ringing': 'घंटी बज रही है', 'In call': 'कॉल पर', 'After-call work': 'कॉल के बाद का काम', 'On break': 'ब्रेक पर', 'Offline': 'ऑफ़लाइन',
  'Open': 'खोलें',
  // customise
  'Customise your dashboard': 'अपना डैशबोर्ड अनुकूलित करें',
  'Choose the cards you want and the order. This is only for you, on every device.': 'जो कार्ड चाहिए और उनका क्रम चुनें। यह केवल आपके लिए है, हर डिवाइस पर।',
  'Up': 'ऊपर', 'Down': 'नीचे', 'Back to the standard layout': 'मानक लेआउट पर वापस', 'Could not keep your choice. Try again.': 'आपकी पसंद सहेजी नहीं जा सकी। फिर कोशिश करें।',
  // sign in
  'Sign in': 'साइन इन', 'Sign in to {name}': '{name} में साइन इन करें', 'Signing in…': 'साइन इन हो रहा है…', 'Checking…': 'जाँच हो रही है…',
  'Enter your code': 'अपना कोड डालें', 'Code': 'कोड', 'Back to password': 'पासवर्ड पर वापस', 'Company ID': 'कंपनी आईडी', 'Email': 'ईमेल', 'Password': 'पासवर्ड',
  'Forgot password?': 'पासवर्ड भूल गए?', 'Short ID, no spaces. Platform administrators: platform': 'छोटी आईडी, बिना स्पेस। प्लेटफ़ॉर्म प्रशासक: platform',
  'Open your authenticator app and type the six-digit code for this account. If you lost your phone, type one of your recovery codes.': 'अपना ऑथेंटिकेटर ऐप खोलें और इस खाते का छह अंकों का कोड डालें। फ़ोन खो गया हो तो अपना कोई रिकवरी कोड डालें।',
  'You were signed out because nothing happened for a while. Sign in again to go on.': 'कुछ देर कोई गतिविधि न होने से आपको साइन आउट कर दिया गया। आगे बढ़ने के लिए फिर साइन इन करें।',
  'Too many attempts. Please wait a minute.': 'बहुत ज़्यादा कोशिशें। कृपया एक मिनट रुकें।',
  // profile
  'My profile': 'मेरी प्रोफ़ाइल', 'Language': 'भाषा', 'Screen language': 'स्क्रीन की भाषा',
  'Hindi text is a first translation and not yet checked by a native speaker. Screens without a translation stay in English.': 'हिंदी पाठ पहला अनुवाद है और अभी किसी मूल भाषी ने इसकी जाँच नहीं की है। जिन स्क्रीन का अनुवाद नहीं है वे अंग्रेज़ी में रहेंगी।',
};
