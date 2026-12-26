// =============================================================================
// ኮራ ስቶክ (Kora Stock v53) — Executive Bilingual Business Message Templates
// (kora-message-templates.js)
// Culturally Respectful Ethiopian Business Etiquette + International Clarity
// • 4 Service Categories × 12 Templates × 3 Channels (SMS / Chat / Email) × 2+1 Languages (am / en / bi)
// • Pure Template Interpolation ({{var}} + {{#if key}}...{{/if}} + {{^if key}}...{{/if}})
// • Built-in UCS-2 (Amharic 70/67 chars) & GSM-7 (English 160/153 chars) SMS Segment Guard
// • Seamless Adapter from KoraDocEngine Canonical Payload -> Template Variables
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;

  // ===========================================================================
  // 1. MASTER TEMPLATE REGISTRY (12 Templates × am/en × sms/chat/email)
  // ===========================================================================
  const MESSAGE_TEMPLATES = {
    // -------------------------------------------------------------------------
    // CATEGORY 1: ግዢና ሽያጭ (SALES & PURCHASE)
    // -------------------------------------------------------------------------
    SALE_PROFORMA: {
      id: 'SALE_PROFORMA',
      category: 'SALES_PURCHASE',
      label: { am: 'ፕሮፎርማ / ዋጋ ማቅረቢያ', en: 'Proforma / Price Quote' },
      am: {
        sms: '{{org_name}} ዋጋ ማቅረቢያ {{invoice_no}}፦ ጠቅላላ {{amount}} {{currency}} (እስከ {{valid_until}} የሚጸና)። {{tracking_link}}',
        chat: [
          '📄 *{{org_name}} — የዋጋ ማቅረቢያ (Proforma)*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣',
          'በጠየቁን መሠረት የዕቃዎች ዋጋ ማቅረቢያ ከዚህ በታች ቀርቧል፦',
          '',
          '🔖 *ሰነድ ቁጥር፦* {{invoice_no}}',
          '📅 *ቀን፦* {{date}}',
          '⏳ *የሚጸናበት ጊዜ፦* እስከ {{valid_until}}',
          '{{#if items_summary}}\n📦 *የዕቃ ዝርዝር፦*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *ጠቅላላ ዋጋ፦* *{{amount}} {{currency}}*',
          '{{#if payment_accounts}}\n🏦 *የክፍያ አካውንቶች፦*\n{{payment_accounts}}{{/if}}',
          '{{#if tracking_link}}\n🔗 *ዝርዝር ሰነድ፦* {{tracking_link}}{{/if}}',
          '',
          'ትዕዛዝዎን ለማረጋገጥ ወይም ማብራሪያ ከፈለጉ በ{{org_phone}} ያግኙን። እናመሰግናለን!'
        ].join('\n'),
        email: {
          subject: 'የዋጋ ማቅረቢያ ({{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ከ{{org_name}} ጋር ለመሥራት ፍላጎት በማሳየትዎ ከልብ እናመሰግናለን። በጠየቁን መሠረት የዋጋ ማቅረቢያ (Proforma Invoice) {{invoice_no}} አዘጋጅተን ልከንልዎታል።',
            '',
            '• ሰነድ ቁጥር፦ {{invoice_no}}',
            '• ቀን፦ {{date}}',
            '• ጠቅላላ ዋጋ፦ {{amount}} {{currency}}',
            '• ዋጋው የሚጸናበት ጊዜ፦ እስከ {{valid_until}}',
            '{{#if items_summary}}\nየዕቃ ዝርዝር፦\n{{items_summary}}{{/if}}',
            '{{#if payment_accounts}}\nየክፍያ አማራጮች፦\n{{payment_accounts}}{{/if}}',
            '',
            'ትዕዛዙን ለማጽደቅ ወይም ማሻሻያ ካለ እባክዎ በዚህ ኢሜይል ይመልሱልን ወይም በ{{org_phone}} ይደውሉልን።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} ({{branch_name}})',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 ሙሉ ዝርዝር ያለው ኦፊሴላዊ Proforma PDF ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} Quote {{invoice_no}}: Total {{amount}} {{currency}}, valid until {{valid_until}}. {{tracking_link}}',
        chat: [
          '📄 *{{org_name}} — Proforma Price Quote*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*,',
          'Thank you for your inquiry. Please find your quotation summary below:',
          '',
          '🔖 *Quote No:* {{invoice_no}}',
          '📅 *Date:* {{date}}',
          '⏳ *Valid Until:* {{valid_until}}',
          '{{#if items_summary}}\n📦 *Items:*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *Total Quote:* *{{amount}} {{currency}}*',
          '{{#if payment_accounts}}\n🏦 *Payment Details:*\n{{payment_accounts}}{{/if}}',
          '{{#if tracking_link}}\n🔗 *View Quote:* {{tracking_link}}{{/if}}',
          '',
          'Reply to confirm your order or call {{org_phone}} for adjustments.'
        ].join('\n'),
        email: {
          subject: 'Proforma Quotation {{invoice_no}} — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'Thank you for the opportunity to quote on your requirements. Please find attached Proforma Invoice {{invoice_no}}.',
            '',
            '• Reference: {{invoice_no}}',
            '• Issue Date: {{date}}',
            '• Total Amount: {{amount}} {{currency}}',
            '• Valid Until: {{valid_until}}',
            '{{#if items_summary}}\nQuoted Items:\n{{items_summary}}{{/if}}',
            '{{#if payment_accounts}}\nBank / Payment Accounts:\n{{payment_accounts}}{{/if}}',
            '',
            'Please let us know if you would like to proceed or require any revisions.',
            '',
            'Best regards,',
            '{{org_name}} ({{branch_name}})',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Official itemized Proforma Invoice (PDF) is attached.'
        }
      }
    },

    SALE_RECEIPT: {
      id: 'SALE_RECEIPT',
      category: 'SALES_PURCHASE',
      label: { am: 'የትዕዛዝ ማረጋገጫ እና ደረሰኝ', en: 'Order Confirmation & Receipt' },
      am: {
        sms: '{{org_name}} ደረሰኝ {{invoice_no}}፦ {{amount}} {{currency}} ተረጋግጧል።{{#if remaining_balance}} ቀሪ፦ {{remaining_balance}}።{{/if}} እናመሰግናለን!',
        chat: [
          '🧾 *{{org_name}} — የትዕዛዝ እና ክፍያ ደረሰኝ*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣ ግዢዎ በተሳካ ሁኔታ ተረጋግጧል።',
          '',
          '📄 *ደረሰኝ ቁጥር፦* {{invoice_no}}',
          '📅 *ቀን፦* {{date}}',
          '🏢 *ቅርንጫፍ፦* {{branch_name}}',
          '{{#if items_summary}}\n📦 *የተገዙ ዕቃዎች፦*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *ጠቅላላ ዋጋ፦* *{{amount}} {{currency}}*',
          '✅ *የተከፈለ፦* {{paid_amount}} {{currency}}',
          '{{#if remaining_balance}}⚠️ *ቀሪ ሂሳብ፦* *{{remaining_balance}} {{currency}}*{{/if}}',
          '{{#if tracking_link}}\n🔗 *ሰነድ / ክትትል፦* {{tracking_link}}{{/if}}',
          '',
          'ከእኛ ጋር ስለገበዩ ከልብ እናመሰግናለን! 🙏'
        ].join('\n'),
        email: {
          subject: 'የትዕዛዝ ማረጋገጫ እና ደረሰኝ ({{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ከ{{org_name}} ስለገበዩ ከልብ እናመሰግናለን። ትዕዛዝዎ እና ክፍያዎ በትክክል መመዝገቡን በዚህ ደረሰኝ እናረጋግጣለን።',
            '',
            '• ደረሰኝ ቁጥር፦ {{invoice_no}}',
            '• ቀን፦ {{date}}',
            '• ቅርንጫፍ፦ {{branch_name}}',
            '• ጠቅላላ ዋጋ፦ {{amount}} {{currency}}',
            '• የተከፈለ መጠን፦ {{paid_amount}} {{currency}}',
            '{{#if remaining_balance}}• ቀሪ ሂሳብ፦ {{remaining_balance}} {{currency}}{{/if}}',
            '{{#if items_summary}}\nየዕቃ ዝርዝር፦\n{{items_summary}}{{/if}}',
            '',
            'ማንኛውም ጥያቄ ካለዎት በ{{org_phone}} ያግኙን።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}}'
          ].join('\n'),
          attachmentNote: '📎 ኦፊሴላዊ የሽያጭ ደረሰኝ (PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} Receipt {{invoice_no}}: {{amount}} {{currency}} confirmed.{{#if remaining_balance}} Bal: {{remaining_balance}}.{{/if}} Thank you!',
        chat: [
          '🧾 *{{org_name}} — Order Confirmation & Receipt*',
          '━━━━━━━━━━━━━━',
          'Thank you, *{{customer_name}}*! Your order has been confirmed.',
          '',
          '📄 *Invoice No:* {{invoice_no}}',
          '📅 *Date:* {{date}}',
          '🏢 *Branch:* {{branch_name}}',
          '{{#if items_summary}}\n📦 *Items:*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *Grand Total:* *{{amount}} {{currency}}*',
          '✅ *Paid:* {{paid_amount}} {{currency}}',
          '{{#if remaining_balance}}⚠️ *Remaining Balance:* *{{remaining_balance}} {{currency}}*{{/if}}',
          '{{#if tracking_link}}\n🔗 *Receipt / Tracking:* {{tracking_link}}{{/if}}',
          '',
          'We appreciate your business!'
        ].join('\n'),
        email: {
          subject: 'Order Confirmation & Receipt {{invoice_no}} — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'Thank you for your business. This email confirms your order and payment receipt {{invoice_no}}.',
            '',
            '• Invoice No: {{invoice_no}}',
            '• Date: {{date}}',
            '• Branch: {{branch_name}}',
            '• Grand Total: {{amount}} {{currency}}',
            '• Paid Amount: {{paid_amount}} {{currency}}',
            '{{#if remaining_balance}}• Balance Due: {{remaining_balance}} {{currency}}{{/if}}',
            '{{#if items_summary}}\nOrder Summary:\n{{items_summary}}{{/if}}',
            '',
            'For any inquiries, please reach us at {{org_phone}}.',
            '',
            'Warm regards,',
            '{{org_name}}'
          ].join('\n'),
          attachmentNote: '📎 Official Sales Invoice / Receipt (PDF) is attached.'
        }
      }
    },

    PURCHASE_ORDER: {
      id: 'PURCHASE_ORDER',
      category: 'SALES_PURCHASE',
      label: { am: 'ለአቅራቢ የሚላክ የግዢ ትዕዛዝ (PO)', en: 'Supplier Purchase Order (PO)' },
      am: {
        sms: '{{org_name}} ግዢ ትዕዛዝ {{invoice_no}}፦ ጠቅላላ {{amount}} {{currency}} · መረከቢያ {{branch_name}} ({{due_date}})።',
        chat: [
          '📑 *{{org_name}} — የግዢ ትዕዛዝ (Purchase Order)*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{supplier_name}}*፣',
          'ከዚህ በታች የተዘረዘሩትን ዕቃዎች እንዲያቀርቡልን በአክብሮት እንጠይቃለን፦',
          '',
          '🔖 *PO ቁጥር፦* {{invoice_no}}',
          '📅 *የትዕዛዝ ቀን፦* {{date}}',
          '📍 *መረከቢያ መጋዘን፦* {{branch_name}}',
          '⏳ *የሚፈለግበት ቀን፦* {{due_date}}',
          '{{#if items_summary}}\n📦 *የታዘዙ ዕቃዎች፦*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *ጠቅላላ የግዢ ዋጋ፦* *{{amount}} {{currency}}*',
          '{{#if notes}}📝 *ማስታወሻ፦* {{notes}}{{/if}}',
          '',
          'እባክዎ የማቅረቢያ ጊዜውን በ{{org_phone}} ያረጋግጡልን። እናመሰግናለን!'
        ].join('\n'),
        email: {
          subject: 'የግዢ ትዕዛዝ (PO {{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{supplier_name}}፣',
            '',
            'በተስማማነው ዋጋና ጥራት መሠረት የግዢ ትዕዛዝ (Purchase Order) {{invoice_no}} ልከንልዎታል።',
            '',
            '• PO ቁጥር፦ {{invoice_no}}',
            '• ቀን፦ {{date}}',
            '• መረከቢያ መጋዘን፦ {{branch_name}}',
            '• የማስረከቢያ ቀን፦ {{due_date}}',
            '• ጠቅላላ ዋጋ፦ {{amount}} {{currency}}',
            '{{#if items_summary}}\nየታዘዙ ዕቃዎች፦\n{{items_summary}}{{/if}}',
            '{{#if notes}}\nተጨማሪ ማስታወሻ፦ {{notes}}{{/if}}',
            '',
            'እባክዎ ዕቃው ሲላክ የPO ቁጥሩን ({{invoice_no}}) በደረሰኙ ላይ ይጥቀሱ።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} — የግዢ ክፍል',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 ኦፊሴላዊ የግዢ ትዕዛዝ (PO PDF) እና የዕቃ ዝርዝር (Excel) ተያይዘዋል።'
        }
      },
      en: {
        sms: '{{org_name}} PO {{invoice_no}}: {{amount}} {{currency}}. Deliver to {{branch_name}} by {{due_date}}. Confirm: {{org_phone}}',
        chat: [
          '📑 *{{org_name}} — Purchase Order (PO)*',
          '━━━━━━━━━━━━━━',
          'Dear *{{supplier_name}}*,',
          'Please supply the following order as per our agreed terms:',
          '',
          '🔖 *PO Number:* {{invoice_no}}',
          '📅 *Order Date:* {{date}}',
          '📍 *Delivery Warehouse:* {{branch_name}}',
          '⏳ *Expected Delivery:* {{due_date}}',
          '{{#if items_summary}}\n📦 *Order Lines:*\n{{items_summary}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '💰 *Total PO Value:* *{{amount}} {{currency}}*',
          '{{#if notes}}📝 *Notes:* {{notes}}{{/if}}',
          '',
          'Kindly confirm dispatch schedule at {{org_phone}}.'
        ].join('\n'),
        email: {
          subject: 'Purchase Order {{invoice_no}} — {{org_name}}',
          body: [
            'Dear {{supplier_name}},',
            '',
            'Please find attached Purchase Order {{invoice_no}} for fulfillment.',
            '',
            '• PO Number: {{invoice_no}}',
            '• Order Date: {{date}}',
            '• Delivery Location: {{branch_name}}',
            '• Requested Delivery Date: {{due_date}}',
            '• Total Amount: {{amount}} {{currency}}',
            '{{#if items_summary}}\nItems Ordered:\n{{items_summary}}{{/if}}',
            '{{#if notes}}\nSpecial Instructions: {{notes}}{{/if}}',
            '',
            'Please quote PO {{invoice_no}} on your delivery note and invoice, and confirm receipt of this order.',
            '',
            'Best regards,',
            'Procurement Team — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Official Purchase Order (PDF) is attached.'
        }
      }
    },

    // -------------------------------------------------------------------------
    // CATEGORY 2: ዱቤ እና የሂሳብ ክትትል (CREDIT / DUBE — 4 PROFESSIONAL TIERS)
    // -------------------------------------------------------------------------
    CREDIT_TIER1_FRIENDLY: {
      id: 'CREDIT_TIER1_FRIENDLY',
      category: 'CREDIT_DUBE',
      tier: 1,
      label: { am: 'ደረጃ 1 — የወዳጅነት ማስታወሻ (3 ቀን በፊት)', en: 'Tier 1 — Friendly Reminder (3 Days Prior)' },
      am: {
        sms: 'ሰላም {{customer_name}}፣ የ{{org_name}} ሰነድ {{invoice_no}} ቀሪ {{amount}} {{currency}} በ{{due_date}} ይደርሳል። እናመሰግናለን!',
        chat: [
          '🤝 *{{org_name}} — የወዳጅነት የሂሳብ ማስታወሻ*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣ እንዴት ነዎት?',
          'ቀጣይ የክፍያ ቀንዎ እየቀረበ መሆኑን በትህትና ለማስታወስ ነው፦',
          '',
          '📄 *ሰነድ ቁጥር፦* {{invoice_no}}',
          '💰 *ቀሪ ሂሳብ፦* *{{amount}} {{currency}}*',
          '📅 *የመክፈያ ቀን፦* {{due_date}} (ከ3 ቀን በኋላ)',
          '{{#if payment_accounts}}\n🏦 *የክፍያ አማራጮች፦*\n{{payment_accounts}}{{/if}}',
          '',
          'ክፍያውን ቀድመው ከፈጸሙ እባክዎ ይህንን ማስታወሻ ይለፉት። ለአጋርነትዎ እናመሰግናለን! 🙏'
        ].join('\n'),
        email: {
          subject: 'ቀለል ያለ የክፍያ ቀን ማስታወሻ ({{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ሰላምና ጤና እንመኝልዎታለን። ከ{{org_name}} ጋር ላለዎት ቀጣይ የንግድ አጋርነት ከልብ እናመሰግናለን።',
            '',
            'የሰነድ {{invoice_no}} ቀሪ ሂሳብ የመክፈያ ቀን በ{{due_date}} እንደሚደርስ በትህትና ለማስታወስ እንወዳለን፦',
            '',
            '• ሰነድ ቁጥር፦ {{invoice_no}}',
            '• ቀሪ ሂሳብ፦ {{amount}} {{currency}}',
            '• የመክፈያ ቀን፦ {{due_date}}',
            '{{#if payment_accounts}}\nየክፍያ መንገዶች (ባንክ / ቴሌብር)፦\n{{payment_accounts}}{{/if}}',
            '',
            'ክፍያውን ቀድመው ከላኩ እባክዎ ደረሰኙን ያጋሩንና ይህንን ማስታወሻ ይለፉት።',
            '',
            'ከልብ ምስጋና ጋር፣',
            '{{org_name}} — የሂሳብ ክፍል',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 የሰነድ {{invoice_no}} ቅጂ ለማጣቀሻነት ተያይዟል።'
        }
      },
      en: {
        sms: 'Hi {{customer_name}}, friendly reminder: {{org_name}} inv {{invoice_no}} ({{amount}} {{currency}}) is due {{due_date}}. Thanks!',
        chat: [
          '🤝 *{{org_name}} — Friendly Payment Reminder*',
          '━━━━━━━━━━━━━━',
          'Hello *{{customer_name}}*, hope business is going well!',
          'Just a courteous heads-up that your upcoming balance is due in 3 days:',
          '',
          '📄 *Reference:* {{invoice_no}}',
          '💰 *Balance Due:* *{{amount}} {{currency}}*',
          '📅 *Due Date:* {{due_date}}',
          '{{#if payment_accounts}}\n🏦 *Payment Accounts:*\n{{payment_accounts}}{{/if}}',
          '',
          'If you have already arranged payment, please disregard this note. Thank you for your partnership!'
        ].join('\n'),
        email: {
          subject: 'Upcoming Payment Reminder — {{invoice_no}} ({{org_name}})',
          body: [
            'Dear {{customer_name}},',
            '',
            'We hope this message finds you well. This is a friendly reminder that invoice {{invoice_no}} will be due on {{due_date}}.',
            '',
            '• Reference: {{invoice_no}}',
            '• Balance Due: {{amount}} {{currency}}',
            '• Due Date: {{due_date}}',
            '{{#if payment_accounts}}\nPayment Methods:\n{{payment_accounts}}{{/if}}',
            '',
            'If payment has already been sent, please ignore this reminder and share your transfer reference so we can update your statement immediately.',
            '',
            'Warm regards,',
            'Accounts Receivable — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Copy of invoice {{invoice_no}} is attached for your convenience.'
        }
      }
    },

    CREDIT_TIER2_DUE_TODAY: {
      id: 'CREDIT_TIER2_DUE_TODAY',
      category: 'CREDIT_DUBE',
      tier: 2,
      label: { am: 'ደረጃ 2 — የዛሬ ክፍያ ማሳወቂያ (Due Today)', en: 'Tier 2 — Payment Due Today' },
      am: {
        sms: '{{org_name}} ማሳሰቢያ፦ ሰነድ {{invoice_no}} ({{amount}} {{currency}}) ዛሬ {{due_date}} ይከፈላል። {{payment_accounts}}',
        chat: [
          '📅 *{{org_name}} — የዛሬ የክፍያ ቀን ማሳወቂያ*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣',
          'የሚከተለው ቀሪ ሂሳብ የመክፈያ ቀን *ዛሬ ({{due_date}})* መሆኑን በአክብሮት እናሳውቃለን፦',
          '',
          '📄 *ሰነድ ቁጥር፦* {{invoice_no}}',
          '💰 *የሚከፈል መጠን፦* *{{amount}} {{currency}}*',
          '📅 *የመክፈያ ቀን፦* ዛሬ ({{due_date}})',
          '━━━━━━━━━━━━━━',
          '🏦 *የክፍያ አካውንቶች (ባንክ / Telebirr)፦*',
          '{{payment_accounts}}',
          '',
          'ክፍያውን ሲፈጽሙ የFT / የዝውውር ማረጋገጫውን እዚህ ይላኩልን። እናመሰግናለን!'
        ].join('\n'),
        email: {
          subject: 'ዛሬ የሚከፈል ሂሳብ ({{invoice_no}} — {{amount}} {{currency}}) | {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'የሰነድ {{invoice_no}} ቀሪ ሂሳብ የመክፈያ ቀን ዛሬ ({{due_date}}) መሆኑን በአክብሮት እናሳውቅዎታለን።',
            '',
            '• ሰነድ ቁጥር፦ {{invoice_no}}',
            '• ዛሬ የሚከፈል መጠን፦ {{amount}} {{currency}}',
            '• የመክፈያ ቀን፦ {{due_date}}',
            '',
            'የክፍያ አካውንቶች (ባንክ / Telebirr)፦',
            '{{payment_accounts}}',
            '',
            'እባክዎ ክፍያውን ካስተላለፉ በኋላ የባንክ ሪፈረንስ (FT No.) ይላኩልን ወይም በ{{org_phone}} ያሳውቁን።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} — የሂሳብ ክፍል',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 የሂሳብ ሰነድ {{invoice_no}} (PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}}: Invoice {{invoice_no}} ({{amount}} {{currency}}) is due today ({{due_date}}). Pay via {{payment_accounts}}',
        chat: [
          '📅 *{{org_name}} — Payment Due Today*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*,',
          'Please note that your balance for the invoice below is due *today ({{due_date}})*:',
          '',
          '📄 *Invoice No:* {{invoice_no}}',
          '💰 *Amount Due:* *{{amount}} {{currency}}*',
          '📅 *Due Date:* Today ({{due_date}})',
          '━━━━━━━━━━━━━━',
          '🏦 *Payment Details (Bank / Telebirr):*',
          '{{payment_accounts}}',
          '',
          'Kindly reply with your transfer reference (FT / Receipt) once completed. Thank you!'
        ].join('\n'),
        email: {
          subject: 'Payment Due Today: {{invoice_no}} ({{amount}} {{currency}}) — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'This is a reminder that payment for invoice {{invoice_no}} is due today, {{due_date}}.',
            '',
            '• Invoice No: {{invoice_no}}',
            '• Amount Due Today: {{amount}} {{currency}}',
            '• Due Date: {{due_date}}',
            '',
            'Payment Details (Bank / Telebirr):',
            '{{payment_accounts}}',
            '',
            'Please share your payment confirmation or bank reference number once processed so we can credit your account promptly.',
            '',
            'Best regards,',
            'Accounts Receivable — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Invoice {{invoice_no}} (PDF) is attached.'
        }
      }
    },

    CREDIT_TIER3_OVERDUE: {
      id: 'CREDIT_TIER3_OVERDUE',
      category: 'CREDIT_DUBE',
      tier: 3,
      label: { am: 'ደረጃ 3 — መደበኛ የዘገየ ዱቤ ማሳሰቢያ (Overdue)', en: 'Tier 3 — Overdue Formal Statement Notice' },
      am: {
        sms: '{{org_name}} መደበኛ ማሳሰቢያ፦ ሰነድ {{invoice_no}} ({{amount}} {{currency}}) ከ{{due_date}} ጀምሮ ዘግይቷል። እባክዎ ዛሬ ያጠናቅቁ። {{org_phone}}',
        chat: [
          '⚠️ *{{org_name}} — መደበኛ የዘገየ ሂሳብ መግለጫ (Overdue)*',
          '━━━━━━━━━━━━━━',
          'የተከበሩ *{{customer_name}}*፣',
          'በመዝገባችን መሠረት የሚከተለው ቀሪ ሂሳብ ከመክፈያ ቀኑ ({{due_date}}) አልፎ ሳይወራረድ ቆይቷል፦',
          '',
          '📄 *ሰነድ ቁጥር፦* {{invoice_no}}',
          '📅 *ያለፈበት ቀን፦* {{due_date}}{{#if days_overdue}} ({{days_overdue}} ቀን አልፏል){{/if}}',
          '🔴 *ጠቅላላ ቀሪ ሂሳብ፦* *{{amount}} {{currency}}*',
          '━━━━━━━━━━━━━━',
          '🏦 *የክፍያ አካውንቶች፦*',
          '{{payment_accounts}}',
          '',
          'የዱቤ አገልግሎትዎ እንዳይቋረጥ እባክዎ ሂሳቡን በአፋጣኝ ያጠናቅቁ ወይም የክፍያ ዕቅድ ለመነጋገር በ{{org_phone}} ዛሬ ያግኙን።'
        ].join('\n'),
        email: {
          subject: 'መደበኛ የዘገየ ሂሳብ መግለጫ — {{invoice_no}} ({{amount}} {{currency}}) | {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'በሂሳብ መዝገባችን መሠረት የሰነድ {{invoice_no}} ቀሪ ክፍያ ከመክፈያ ቀኑ ({{due_date}}) አልፎ ሳይጠናቀቅ መቆየቱን በአክብሮት እናሳውቃለን።',
            '',
            '• ሰነድ ቁጥር፦ {{invoice_no}}',
            '• የመክፈያ ቀን፦ {{due_date}}{{#if days_overdue}} ({{days_overdue}} ቀናት አልፈዋል){{/if}}',
            '• ጠቅላላ ቀሪ ሂሳብ፦ {{amount}} {{currency}}',
            '',
            'የክፍያ አካውንቶች፦',
            '{{payment_accounts}}',
            '',
            'የንግድ አጋርነታችንና የዱቤ አገልግሎትዎ ያለመቋረጥ እንዲቀጥል እባክዎ ክፍያውን በ48 ሰዓታት ውስጥ እንዲፈጽሙና ደረሰኙን እንዲልኩልን በአክብሮት እንጠይቃለን። የሂሳብ ልዩነት ካለ ወይም የክፍያ መርሐ ግብር ለመነጋገር እባክዎ በ{{org_phone}} በአስቸኳይ ያግኙን።',
            '',
            'ከአክብሮት ጋር፣',
            'የፋይናንስና ኦዲት ክፍል — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 ሙሉ የደንበኛ የሂሳብ መግለጫ (Account Statement PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} OVERDUE Notice: Inv {{invoice_no}} ({{amount}} {{currency}}) past due since {{due_date}}. Settle urgently: {{org_phone}}',
        chat: [
          '⚠️ *{{org_name}} — Formal Overdue Account Notice*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*,',
          'Our records indicate the following balance remains unpaid past its due date:',
          '',
          '📄 *Reference:* {{invoice_no}}',
          '📅 *Original Due Date:* {{due_date}}{{#if days_overdue}} ({{days_overdue}} days overdue){{/if}}',
          '🔴 *Overdue Balance:* *{{amount}} {{currency}}*',
          '━━━━━━━━━━━━━━',
          '🏦 *Settlement Accounts:*',
          '{{payment_accounts}}',
          '',
          'To avoid credit hold on new orders, please arrange settlement promptly and share your transfer receipt, or call {{org_phone}} today to reconcile.'
        ].join('\n'),
        email: {
          subject: 'OVERDUE Account Statement: {{invoice_no}} ({{amount}} {{currency}}) — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'According to our accounting records, your balance for invoice {{invoice_no}} remains outstanding past its due date of {{due_date}}.',
            '',
            '• Invoice Reference: {{invoice_no}}',
            '• Original Due Date: {{due_date}}{{#if days_overdue}} ({{days_overdue}} days overdue){{/if}}',
            '• Outstanding Balance: {{amount}} {{currency}}',
            '',
            'Settlement Accounts:',
            '{{payment_accounts}}',
            '',
            'Please arrange full settlement within 48 hours and send the payment confirmation so we may keep your credit facility in good standing. If you have already paid or notice any discrepancy, please contact our finance desk immediately at {{org_phone}}.',
            '',
            'Sincerely,',
            'Finance & Credit Control — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Full Statement of Account (PDF) is attached for reconciliation.'
        }
      }
    },

    CREDIT_TIER4_PAYMENT_THANKYOU: {
      id: 'CREDIT_TIER4_PAYMENT_THANKYOU',
      category: 'CREDIT_DUBE',
      tier: 4,
      label: { am: 'ደረጃ 4 — የክፍያ መቀበያ እና ምስጋና', en: 'Tier 4 — Payment Received & Thank You' },
      am: {
        sms: '{{org_name}} ምስጋና፦ ለ{{invoice_no}} {{paid_amount}} {{currency}} ደርሶናል። ቀሪ፦ {{remaining_balance}} {{currency}}። እናመሰግናለን!',
        chat: [
          '✅ *{{org_name}} — የክፍያ ማረጋገጫ እና ምስጋና*',
          '━━━━━━━━━━━━━━',
          'የተከበሩ *{{customer_name}}*፣ ክፍያዎ በትክክል ደርሶናል። ከልብ እናመሰግናለን! 🙏',
          '',
          '📄 *ሰነድ ቁጥር፦* {{invoice_no}}',
          '📅 *የክፍያ ቀን፦* {{date}}',
          '💚 *የገባ ክፍያ፦* *{{paid_amount}} {{currency}}*',
          '{{#if ft_ref}}🔖 *ማጣቀሻ (FT)፦* {{ft_ref}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '{{#if remaining_balance}}📌 *አዲስ ቀሪ ሂሳብ፦* *{{remaining_balance}} {{currency}}*{{/if}}',
          '{{^if remaining_balance}}🎉 *ቀሪ ሂሳብ፦* 0 {{currency}} (ሙሉ በሙሉ ተወራርዷል!){{/if}}',
          '',
          'ለታማኝ የንግድ አጋርነትዎ ሁልጊዜ እናመሰግናለን!'
        ].join('\n'),
        email: {
          subject: 'የክፍያ ማረጋገጫ እና ምስጋና ({{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ለሰነድ {{invoice_no}} የላኩት ክፍያ በትክክል መግባቱን እና የሂሳብ መዝገብዎ መዘመኑን በደስታ እናረጋግጣለን።',
            '',
            '• ሰነድ ቁጥር፦ {{invoice_no}}',
            '• የክፍያ ቀን፦ {{date}}',
            '• የተከፈለ መጠን፦ {{paid_amount}} {{currency}}',
            '{{#if ft_ref}}• የባንክ ማጣቀሻ (FT)፦ {{ft_ref}}{{/if}}',
            '{{#if remaining_balance}}• ቀሪ ሂሳብ፦ {{remaining_balance}} {{currency}}{{/if}}',
            '{{^if remaining_balance}}• ቀሪ ሂሳብ፦ 0 {{currency}} (ሙሉ በሙሉ ተከፍሏል){{/if}}',
            '',
            'ለታማኝነትዎ እና ለቀጣይ የንግድ አጋርነትዎ ከልብ እናመሰግናለን።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} — የሂሳብ ክፍል',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 የተዘመነ የክፍያ ደረሰኝ / መግለጫ (PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}}: Payment of {{paid_amount}} {{currency}} received for {{invoice_no}}. Remaining bal: {{remaining_balance}} {{currency}}. Thank you!',
        chat: [
          '✅ *{{org_name}} — Payment Received & Thank You*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*, we have received your payment. Thank you!',
          '',
          '📄 *Reference:* {{invoice_no}}',
          '📅 *Date:* {{date}}',
          '💚 *Amount Received:* *{{paid_amount}} {{currency}}*',
          '{{#if ft_ref}}🔖 *Bank Ref (FT):* {{ft_ref}}{{/if}}',
          '━━━━━━━━━━━━━━',
          '{{#if remaining_balance}}📌 *Updated Balance Due:* *{{remaining_balance}} {{currency}}*{{/if}}',
          '{{^if remaining_balance}}🎉 *Remaining Balance:* 0 {{currency}} (Paid in Full!){{/if}}',
          '',
          'We truly appreciate your promptness and continued partnership.'
        ].join('\n'),
        email: {
          subject: 'Payment Receipt & Thank You — {{invoice_no}} ({{org_name}})',
          body: [
            'Dear {{customer_name}},',
            '',
            'Thank you for your payment. We confirm that the funds below have been received and credited to your account.',
            '',
            '• Invoice Reference: {{invoice_no}}',
            '• Payment Date: {{date}}',
            '• Amount Received: {{paid_amount}} {{currency}}',
            '{{#if ft_ref}}• Bank Reference: {{ft_ref}}{{/if}}',
            '{{#if remaining_balance}}• Remaining Balance: {{remaining_balance}} {{currency}}{{/if}}',
            '{{^if remaining_balance}}• Remaining Balance: 0 {{currency}} (Settled in Full){{/if}}',
            '',
            'Thank you for your valued business.',
            '',
            'Warm regards,',
            'Accounts Department — {{org_name}}',
            '{{org_phone}}'
          ].join('\n'),
          attachmentNote: '📎 Updated Payment Receipt (PDF) is attached.'
        }
      }
    },

    // -------------------------------------------------------------------------
    // CATEGORY 3: ትራንስፖርት እና ጭነት (TRANSPORT & LOGISTICS)
    // -------------------------------------------------------------------------
    LOGISTICS_DISPATCH_DRIVER: {
      id: 'LOGISTICS_DISPATCH_DRIVER',
      category: 'TRANSPORT_LOGISTICS',
      label: { am: 'ለሹፌር የሚላክ የጭነት ትዕዛዝ (Dispatch / Gate Pass)', en: 'Load Dispatch to Driver' },
      am: {
        sms: '{{org_name}} ጭነት {{invoice_no}}፦ {{pickup_location}} ➔ {{dropoff_location}} ({{total_qty}}){{^if hide_prices}} {{amount}}ብር{{/if}}። GP:{{gate_pass_no}}',
        chat: [
          '🚛 *{{org_name}} — የጭነት መመሪያ (Dispatch)*',
          '━━━━━━━━━━━━━━',
          'ሰላም ሹፌር *{{driver_name}}* ({{plate_no}})፣',
          '',
          '🔖 *የጭነት ቁጥር፦* {{invoice_no}}',
          '{{#if gate_pass_no}}🎫 *የመውጫ ፈቃድ (Gate Pass)፦* {{gate_pass_no}}{{/if}}',
          '🟢 *መጫኛ ቦታ፦* {{pickup_location}}',
          '🏁 *ማራገፊያ ቦታ፦* {{dropoff_location}}',
          '👤 *ተረካቢ፦* {{customer_name}} ({{customer_phone}})',
          '━━━━━━━━━━━━━━',
          '📦 *የዕቃ ዝርዝር ({{total_qty}})፦*',
          '{{items_summary}}',
          '{{^if hide_prices}}\n💰 *የጭነት ክፍያ፦* *{{amount}} {{currency}}*{{/if}}',
          '{{#if hide_prices}}\n🔒 _የዋጋ መረጃ ተደብቋል (Gate Pass Mode)_{{/if}}',
          '{{#if tracking_link}}\n🗺️ *ካርታ / መንገድ፦* {{tracking_link}}{{/if}}',
          '',
          'መልካም ጉዞ! መድረሻ ሲደርሱ የደንበኛውን e-POD OTP ይቀበሉ።'
        ].join('\n'),
        email: {
          subject: 'የጭነት መመሪያ / Waybill ({{invoice_no}}) — {{pickup_location}} ➔ {{dropoff_location}}',
          body: [
            'ሰላም {{driver_name}} ({{plate_no}})፣',
            '',
            'የሚከተለው የጭነት ትዕዛዝ ({{invoice_no}}) ተመድቦልዎታል፦',
            '',
            '• የጭነት ቁጥር፦ {{invoice_no}}',
            '{{#if gate_pass_no}}• Gate Pass ቁጥር፦ {{gate_pass_no}}{{/if}}',
            '• መጫኛ ቦታ፦ {{pickup_location}}',
            '• ማራገፊያ ቦታ፦ {{dropoff_location}}',
            '• ተረካቢ ደንበኛ፦ {{customer_name}} ({{customer_phone}})',
            '{{^if hide_prices}}• የተስማማ የጭነት ክፍያ፦ {{amount}} {{currency}}{{/if}}',
            '',
            'የዕቃ ዝርዝር ({{total_qty}})፦',
            '{{items_summary}}',
            '',
            'እባክዎ ዕቃውን ሲያራግፉ የተረካቢውን OTP / ፊርማ በe-POD ያረጋግጡ።',
            '',
            '{{org_name}} — Dispatch Desk ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 የጭነት ሰነድ (Waybill / Gate Pass PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} Load {{invoice_no}}: {{pickup_location}} -> {{dropoff_location}} ({{total_qty}}){{^if hide_prices}} {{amount}}ETB{{/if}} GP:{{gate_pass_no}}',
        chat: [
          '🚛 *{{org_name}} — Driver Dispatch Order*',
          '━━━━━━━━━━━━━━',
          'Driver: *{{driver_name}}* ({{plate_no}})',
          '',
          '🔖 *Load No:* {{invoice_no}}',
          '{{#if gate_pass_no}}🎫 *Gate Pass:* {{gate_pass_no}}{{/if}}',
          '🟢 *Pickup:* {{pickup_location}}',
          '🏁 *Dropoff:* {{dropoff_location}}',
          '👤 *Receiver:* {{customer_name}} ({{customer_phone}})',
          '━━━━━━━━━━━━━━',
          '📦 *Cargo ({{total_qty}}):*',
          '{{items_summary}}',
          '{{^if hide_prices}}\n💰 *Agreed Freight:* *{{amount}} {{currency}}*{{/if}}',
          '{{#if hide_prices}}\n🔒 _Prices hidden (Gate Pass Mode)_{{/if}}',
          '{{#if tracking_link}}\n🗺️ *Navigation:* {{tracking_link}}{{/if}}',
          '',
          'Drive safely! Capture receiver OTP / signature on e-POD upon dropoff.'
        ].join('\n'),
        email: {
          subject: 'Load Dispatch {{invoice_no}}: {{pickup_location}} -> {{dropoff_location}}',
          body: [
            'Hello {{driver_name}} ({{plate_no}}),',
            '',
            'You have been dispatched for Load {{invoice_no}}. Please review the route and cargo instructions below:',
            '',
            '• Load Ref: {{invoice_no}}',
            '{{#if gate_pass_no}}• Gate Pass: {{gate_pass_no}}{{/if}}',
            '• Pickup: {{pickup_location}}',
            '• Dropoff: {{dropoff_location}}',
            '• Receiver: {{customer_name}} ({{customer_phone}})',
            '{{^if hide_prices}}• Agreed Freight Rate: {{amount}} {{currency}}{{/if}}',
            '',
            'Cargo Manifest ({{total_qty}}):',
            '{{items_summary}}',
            '',
            'Please verify delivery via e-POD OTP / signature upon arrival.',
            '',
            'Dispatch Operations — {{org_name}} ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 Official Waybill / Gate Pass (PDF) is attached.'
        }
      }
    },

    LOGISTICS_ETA_UPDATE: {
      id: 'LOGISTICS_ETA_UPDATE',
      category: 'TRANSPORT_LOGISTICS',
      label: { am: 'የጉዞ እና የመድረሻ ሰዓት ማሳወቂያ (In-Transit / ETA)', en: 'In-Transit & ETA Update' },
      am: {
        sms: '{{org_name}} ጭነት {{invoice_no}} መንገድ ላይ ነው! ሹፌር {{driver_name}} ({{driver_phone}}) · ግምት {{eta_time}}። OTP:{{epod_otp}}',
        chat: [
          '🚚 *{{org_name}} — ትዕዛዝዎ መንገድ ላይ ነው!*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣',
          'የታዘዘው ዕቃዎ ከመጋዘን ወጥቶ ወደ *{{dropoff_location}}* በመጓዝ ላይ ነው።',
          '',
          '🔖 *ጭነት ቁጥር፦* {{invoice_no}}',
          '⏱️ *ግምታዊ የመድረሻ ሰዓት (ETA)፦* *{{eta_time}}*',
          '🚛 *ሹፌር / መኪና፦* {{driver_name}} ({{plate_no}})',
          '📞 *የሹፌር ስልክ፦* {{driver_phone}}',
          '{{#if epod_otp}}🔐 *የርክክብ ሚስጥር ኮድ (OTP)፦* *{{epod_otp}}* _(ዕቃውን ሲረከቡ ለሹፌሩ ይስጡ)_{{/if}}',
          '{{#if tracking_link}}\n📍 *ቀጥታ መከታተያ ካርታ፦* {{tracking_link}}{{/if}}',
          '',
          'ማራገፊያ ቦታው ዝግጁ እንዲሆን በትህትና እናሳስባለን!'
        ].join('\n'),
        email: {
          subject: 'ትዕዛዝዎ መንገድ ላይ ነው ({{invoice_no}} · ETA {{eta_time}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ዕቃዎ ({{invoice_no}}) ከ{{pickup_location}} ተጭኖ ወደ {{dropoff_location}} በመጓዝ ላይ መሆኑን በደስታ እናሳውቅዎታለን።',
            '',
            '• ጭነት ቁጥር፦ {{invoice_no}}',
            '• ግምታዊ የመድረሻ ሰዓት (ETA)፦ {{eta_time}}',
            '• ሹፌር፦ {{driver_name}} ({{driver_phone}})',
            '• ሰሌዳ ቁጥር፦ {{plate_no}}',
            '{{#if epod_otp}}• የርክክብ OTP ኮድ፦ {{epod_otp}} (ዕቃውን በትክክል ቆጥረው ሲረከቡ ብቻ ለሹፌሩ ያጋሩ){{/if}}',
            '{{#if tracking_link}}• ቀጥታ ክትትል፦ {{tracking_link}}{{/if}}',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} — Logistics Desk ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 የጭነት ዝርዝር (Delivery Note PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} Order {{invoice_no}} is on the way! ETA: {{eta_time}}. Driver: {{driver_name}} ({{driver_phone}}). OTP:{{epod_otp}}',
        chat: [
          '🚚 *{{org_name}} — Your Delivery Is In Transit!*',
          '━━━━━━━━━━━━━━',
          'Hello *{{customer_name}}*,',
          'Your shipment has departed {{pickup_location}} and is heading to *{{dropoff_location}}*.',
          '',
          '🔖 *Load Ref:* {{invoice_no}}',
          '⏱️ *Estimated Arrival (ETA):* *{{eta_time}}*',
          '🚛 *Driver / Vehicle:* {{driver_name}} ({{plate_no}})',
          '📞 *Driver Phone:* {{driver_phone}}',
          '{{#if epod_otp}}🔐 *Delivery OTP:* *{{epod_otp}}* _(share only upon verifying cargo)_{{/if}}',
          '{{#if tracking_link}}\n📍 *Live Tracking:* {{tracking_link}}{{/if}}'
        ].join('\n'),
        email: {
          subject: 'Shipment In Transit {{invoice_no}} (ETA: {{eta_time}}) — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'Your order {{invoice_no}} is currently in transit from {{pickup_location}} to {{dropoff_location}}.',
            '',
            '• Load Reference: {{invoice_no}}',
            '• Estimated Arrival (ETA): {{eta_time}}',
            '• Driver: {{driver_name}} ({{driver_phone}})',
            '• Vehicle Plate: {{plate_no}}',
            '{{#if epod_otp}}• Receiver OTP: {{epod_otp}} (provide to driver only after inspecting your goods){{/if}}',
            '{{#if tracking_link}}• Live Route Tracking: {{tracking_link}}{{/if}}',
            '',
            'Best regards,',
            'Logistics Team — {{org_name}} ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 Dispatch Delivery Note (PDF) is attached.'
        }
      }
    },

    LOGISTICS_EPOD_CONFIRMED: {
      id: 'LOGISTICS_EPOD_CONFIRMED',
      category: 'TRANSPORT_LOGISTICS',
      label: { am: 'የርክክብ ማረጋገጫ (e-POD Delivery Confirmation)', en: 'e-POD Delivery Confirmation' },
      am: {
        sms: '{{org_name}} ርክክብ ተረጋገጠ! {{invoice_no}} በ{{receiver_name}} ({{date}}) በሰላም ተረክቧል። እናመሰግናለን!',
        chat: [
          '✅ *{{org_name}} — የርክክብ ማረጋገጫ (e-POD)*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣',
          'ጭነት *{{invoice_no}}* በሰላም መረከቡ በዲጂታል e-POD ተረጋግጧል።',
          '',
          '📍 *መድረሻ፦* {{dropoff_location}}',
          '👤 *ተረካቢ፦* {{receiver_name}}',
          '📅 *የርክክብ ሰዓት፦* {{date}}',
          '📦 *የተረከበ ብዛት፦* {{total_qty}}',
          '🛡️ *ማረጋገጫ፦* OTP / ፊርማ ተረጋግጧል ✓',
          '{{#if tracking_link}}\n🔗 *ዲጂታል e-POD ሰነድ፦* {{tracking_link}}{{/if}}',
          '',
          'ስለመረጡን ከልብ እናመሰግናለን! 🙏'
        ].join('\n'),
        email: {
          subject: 'የርክክብ ማረጋገጫ e-POD ({{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'የሰነድ {{invoice_no}} ዕቃዎች በሰላም መድረሳቸውንና በዲጂታል e-POD መረጋገጣቸውን እናሳውቅዎታለን።',
            '',
            '• ጭነት ቁጥር፦ {{invoice_no}}',
            '• መድረሻ ቦታ፦ {{dropoff_location}}',
            '• የተረከበው ሰው፦ {{receiver_name}}',
            '• ቀን እና ሰዓት፦ {{date}}',
            '• የተረከበ ብዛት፦ {{total_qty}}',
            '',
            'ማንኛውም አስተያየት ካለዎት በ{{org_phone}} ያግኙን።',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}}'
          ].join('\n'),
          attachmentNote: '📎 የተፈረመ ዲጂታል e-POD እና ኦፊሴላዊ Waybill (PDF) ተያይዘዋል።'
        }
      },
      en: {
        sms: '{{org_name}} Delivered! {{invoice_no}} signed by {{receiver_name}} on {{date}} (e-POD Verified). Thank you!',
        chat: [
          '✅ *{{org_name}} — Delivery Confirmed (e-POD)*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*,',
          'Shipment *{{invoice_no}}* has been safely delivered and verified via digital e-POD.',
          '',
          '📍 *Dropoff:* {{dropoff_location}}',
          '👤 *Received By:* {{receiver_name}}',
          '📅 *Timestamp:* {{date}}',
          '📦 *Delivered Qty:* {{total_qty}}',
          '🛡️ *Verification:* OTP / Signature Verified ✓',
          '{{#if tracking_link}}\n🔗 *Digital e-POD:* {{tracking_link}}{{/if}}',
          '',
          'Thank you for shipping with {{org_name}}!'
        ].join('\n'),
        email: {
          subject: 'Delivery Confirmed (e-POD) — {{invoice_no}} | {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'We are pleased to confirm that shipment {{invoice_no}} has been delivered and digitally verified.',
            '',
            '• Load Reference: {{invoice_no}}',
            '• Delivery Location: {{dropoff_location}}',
            '• Received By: {{receiver_name}}',
            '• Delivery Time: {{date}}',
            '• Quantity Delivered: {{total_qty}}',
            '',
            'Thank you for choosing {{org_name}}.',
            '',
            'Best regards,',
            '{{org_name}} ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 Signed Proof of Delivery (e-POD PDF) is attached.'
        }
      }
    },

    // -------------------------------------------------------------------------
    // CATEGORY 4: ገበያ እና ኮሚሽን (MARKET & BROKER)
    // -------------------------------------------------------------------------
    MARKET_PROMO_SHARE: {
      id: 'MARKET_PROMO_SHARE',
      category: 'MARKET_BROKER',
      label: { am: 'የምርት ቅናሽ / ኮሚሽን ማጋሪያ (Promo Share)', en: 'Product Promo & Broker Share' },
      am: {
        sms: '{{product_title}} — {{amount}} {{currency}}/{{unit}} ({{org_name}})። በEscrow ዋስትና ይዘዙ፦ {{tracking_link}}',
        chat: [
          '🔥 *{{product_title}}*',
          '━━━━━━━━━━━━━━',
          '💰 *ዋጋ፦* *{{amount}} {{currency}}* / {{unit}}',
          '{{#if bulk_price}}📦 *የጅምላ ቅናሽ ({{bulk_min}}+):* *{{bulk_price}} {{currency}}*{{/if}}',
          '{{#if specs_line}}📐 *ዝርዝር (Spec):* {{specs_line}}{{/if}}',
          '✅ *ሁኔታ፦* {{stock_status}} · 📍 {{branch_name}}',
          '🛡️ *በEscrow የተጠበቀ ግዢ* — {{org_name}}',
          '',
          '👉 *አሁን ለማዘዝ ወይም ዋጋ ለመጠየቅ፦*',
          '{{tracking_link}}'
        ].join('\n'),
        email: {
          subject: 'ልዩ የገበያ ቅናሽ፦ {{product_title}} ({{amount}} {{currency}}) — {{org_name}}',
          body: [
            'ሰላም {{customer_name}}፣',
            '',
            'በ{{org_name}} ገበያ ላይ ዝግጁ የሆነውን ጥራት ያለው ምርት ልናጋራዎ እንወዳለን፦',
            '',
            '• ምርት፦ {{product_title}}',
            '• ዋጋ፦ {{amount}} {{currency}} / {{unit}}',
            '{{#if bulk_price}}• የጅምላ ዋጋ ({{bulk_min}}+): {{bulk_price}} {{currency}}{{/if}}',
            '{{#if specs_line}}• ቴክኒካል ዝርዝር፦ {{specs_line}}{{/if}}',
            '• ክምችት / ቦታ፦ {{stock_status}} ({{branch_name}})',
            '',
            'ሙሉ ፎቶዎችን ለማየትና በEscrow ዋስትና ለማዘዝ ሊንኩን ይንኩ፦',
            '{{tracking_link}}',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 የምርቱ ባለከፍተኛ ጥራት ፎቶ ካርድ (PNG) ተያይዟል።'
        }
      },
      en: {
        sms: '{{product_title}} at {{amount}} {{currency}}/{{unit}} ({{org_name}}). Order with Escrow: {{tracking_link}}',
        chat: [
          '🔥 *{{product_title}}*',
          '━━━━━━━━━━━━━━',
          '💰 *Price:* *{{amount}} {{currency}}* / {{unit}}',
          '{{#if bulk_price}}📦 *Wholesale ({{bulk_min}}+):* *{{bulk_price}} {{currency}}*{{/if}}',
          '{{#if specs_line}}📐 *Specs:* {{specs_line}}{{/if}}',
          '✅ *Availability:* {{stock_status}} · 📍 {{branch_name}}',
          '🛡️ *Escrow Trade Assurance* — {{org_name}}',
          '',
          '👉 *Order or Request Bulk Quote:*',
          '{{tracking_link}}'
        ].join('\n'),
        email: {
          subject: 'Featured Offer: {{product_title}} ({{amount}} {{currency}}) — {{org_name}}',
          body: [
            'Hello {{customer_name}},',
            '',
            'Explore our ready-to-ship offer available now on the {{org_name}} Marketplace:',
            '',
            '• Product: {{product_title}}',
            '• Unit Price: {{amount}} {{currency}} / {{unit}}',
            '{{#if bulk_price}}• Bulk Tier ({{bulk_min}}+): {{bulk_price}} {{currency}}{{/if}}',
            '{{#if specs_line}}• Technical Specs: {{specs_line}}{{/if}}',
            '• Status & Location: {{stock_status}} ({{branch_name}})',
            '',
            'View photos, technical specs, and order securely with Escrow protection:',
            '{{tracking_link}}',
            '',
            'Best regards,',
            '{{org_name}} ({{org_phone}})'
          ].join('\n'),
          attachmentNote: '📎 High-resolution Product Offer Card (PNG) is attached.'
        }
      }
    },

    MARKET_RFQ_RESPONSE: {
      id: 'MARKET_RFQ_RESPONSE',
      category: 'MARKET_BROKER',
      label: { am: 'የጅምላ ዋጋ ድርድር መልስ (RFQ Response)', en: 'RFQ Response & Negotiation Update' },
      am: {
        sms: '{{org_name}} RFQ {{invoice_no}} መልስ፦ {{product_title}} ({{total_qty}}) በ{{amount}} {{currency}} ቀርቧል (እስከ {{valid_until}})።',
        chat: [
          '🤝 *{{org_name}} — የጅምላ ዋጋ ድርድር መልስ (RFQ)*',
          '━━━━━━━━━━━━━━',
          'ሰላም የተከበሩ *{{customer_name}}*፣',
          'ለጠየቁን የጅምላ ዋጋ ድርድር ({{invoice_no}}) ምርጥ የቅናሽ ዋጋችንን አዘጋጅተናል፦',
          '',
          '📦 *ምርት፦* {{product_title}} ({{total_qty}})',
          '💰 *የተሰጠ የጅምላ ዋጋ፦* *{{amount}} {{currency}}* / {{unit}}',
          '🧾 *ጠቅላላ ድምር፦* *{{grand_total}} {{currency}}*',
          '⏳ *ዋጋው የሚጸናው፦* እስከ {{valid_until}}',
          '{{#if notes}}📝 *የሻጭ ማስታወሻ፦* {{notes}}{{/if}}',
          '{{#if tracking_link}}\n👉 *ለመቀበልና ለማዘዝ፦* {{tracking_link}}{{/if}}',
          '',
          'ይህንን ዋጋ ለማጽደቅ ወይም ተጨማሪ ድርድር ካለ ይመልሱልን።'
        ].join('\n'),
        email: {
          subject: 'የጅምላ ዋጋ ድርድር መልስ (RFQ {{invoice_no}}) — {{org_name}}',
          body: [
            'የተከበሩ {{customer_name}}፣',
            '',
            'ለላኩልን የጅምላ ዋጋ ጥያቄ (RFQ {{invoice_no}}) ከዚህ በታች ያለውን ልዩ ቅናሽ አቅርበናል፦',
            '',
            '• RFQ ቁጥር፦ {{invoice_no}}',
            '• ምርት እና ብዛት፦ {{product_title}} — {{total_qty}}',
            '• የተሰጠ ነጠላ ዋጋ፦ {{amount}} {{currency}} / {{unit}}',
            '• ጠቅላላ ዋጋ፦ {{grand_total}} {{currency}}',
            '• የሚጸናበት ጊዜ፦ እስከ {{valid_until}}',
            '{{#if notes}}• ማስታወሻ፦ {{notes}}{{/if}}',
            '',
            'ዋጋውን ለመቀበልና በEscrow ወይም በB2B ዱቤ ለማዘዝ ሊንኩን ይጠቀሙ ወይም በ{{org_phone}} ያግኙን፦',
            '{{tracking_link}}',
            '',
            'ከአክብሮት ጋር፣',
            '{{org_name}} — B2B Wholesale Desk'
          ].join('\n'),
          attachmentNote: '📎 የRFQ ድርድር ማጠቃለያ (PDF) ተያይዟል።'
        }
      },
      en: {
        sms: '{{org_name}} RFQ {{invoice_no}} Offer: {{product_title}} ({{total_qty}}) @ {{amount}} {{currency}}, valid till {{valid_until}}.',
        chat: [
          '🤝 *{{org_name}} — Wholesale RFQ Counter-Offer*',
          '━━━━━━━━━━━━━━',
          'Dear *{{customer_name}}*,',
          'We have reviewed your bulk request (*{{invoice_no}}*) and prepared our best wholesale rate:',
          '',
          '📦 *Item:* {{product_title}} ({{total_qty}})',
          '💰 *Offered Unit Rate:* *{{amount}} {{currency}}* / {{unit}}',
          '🧾 *Total Order Value:* *{{grand_total}} {{currency}}*',
          '⏳ *Offer Valid Until:* {{valid_until}}',
          '{{#if notes}}📝 *Supplier Note:* {{notes}}{{/if}}',
          '{{#if tracking_link}}\n👉 *Accept & Convert to Order:* {{tracking_link}}{{/if}}'
        ].join('\n'),
        email: {
          subject: 'Wholesale RFQ Offer {{invoice_no}}: {{product_title}} — {{org_name}}',
          body: [
            'Dear {{customer_name}},',
            '',
            'Thank you for your RFQ ({{invoice_no}}). Please find our formal wholesale offer below:',
            '',
            '• RFQ Reference: {{invoice_no}}',
            '• Product & Quantity: {{product_title}} ({{total_qty}})',
            '• Offered Unit Price: {{amount}} {{currency}} / {{unit}}',
            '• Estimated Total: {{grand_total}} {{currency}}',
            '• Valid Until: {{valid_until}}',
            '{{#if notes}}• Supplier Note: {{notes}}{{/if}}',
            '',
            'To accept this offer and lock inventory via Escrow or B2B Credit, use the link below or contact {{org_phone}}:',
            '{{tracking_link}}',
            '',
            'Best regards,',
            'B2B Sales Team — {{org_name}}'
          ].join('\n'),
          attachmentNote: '📎 Formal RFQ Quote Sheet (PDF) is attached.'
        }
      }
    }
  };

  // ===========================================================================
  // 2. TEMPLATE INTERPOLATION ENGINE ({{var}}, {{#if k}}...{{/if}}, {{^if k}}...{{/if}})
  // ===========================================================================
  function isTruthyVar(val) {
    if (val === undefined || val === null || val === false) return false;
    const s = String(val).trim();
    if (!s || s === '0' || s === '0.00' || s === 'false') return false;
    return true;
  }

  function interpolateTemplate(tplStr, vars = {}) {
    let out = String(tplStr || '');
    // Positive conditionals: {{#if key}}...{{/if}}
    out = out.replace(/\{\{#if\s+([a-zA-Z0-9_]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, key, inner) =>
      isTruthyVar(vars[key]) ? inner : ''
    );
    // Negative conditionals: {{^if key}}...{{/if}}
    out = out.replace(/\{\{\^if\s+([a-zA-Z0-9_]+)\}\}([\s\S]*?)\{\{\/if\}\}/g, (_, key, inner) =>
      !isTruthyVar(vars[key]) ? inner : ''
    );
    // Variable substitution: {{key}}
    out = out.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, key) => {
      const v = vars[key];
      return v === undefined || v === null ? '' : String(v);
    });
    // Clean redundant blank lines & trailing spaces
    return out.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
  }

  function measureSms(text) {
    const s = String(text || '');
    const ascii = /^[\x20-\x7E\r\n]*$/.test(s);
    const len = s.length;
    if (ascii) {
      const segs = len <= 160 ? 1 : Math.ceil(len / 153);
      return { encoding: 'GSM-7', chars: len, segments: segs, maxRecommended: 160 };
    }
    const segs = len <= 70 ? 1 : Math.ceil(len / 67);
    return { encoding: 'UCS-2', chars: len, segments: segs, maxRecommended: 134 };
  }

  function clampSmsText(text, maxSegments = 2) {
    const s = String(text || '').replace(/\s+/g, ' ').trim();
    const ascii = /^[\x20-\x7E]*$/.test(s);
    const limit = ascii ? (maxSegments === 1 ? 160 : 306) : (maxSegments === 1 ? 70 : 134);
    return s.length <= limit ? s : s.slice(0, limit - 1) + '…';
  }

  // ===========================================================================
  // 3. PUBLIC RENDER API (Supports 'am' | 'en' | 'bi' + All 3 Channels)
  // ===========================================================================
  function renderMessage(templateId, vars = {}, opts = {}) {
    const tpl = MESSAGE_TEMPLATES[String(templateId || '').toUpperCase()];
    if (!tpl) return { ok: false, error: 'TEMPLATE_NOT_FOUND' };

    const lang = ['am', 'en', 'bi'].includes(opts.lang) ? opts.lang : (K?.state?.lang || 'am');
    const channel = ['sms', 'chat', 'email'].includes(opts.channel) ? opts.channel : 'chat';
    const ctx = {
      org_name: lang === 'en' ? (K?.state?.org?.enName || 'Kora Stock') : (K?.state?.org?.amName || 'ኮራ ስቶክ'),
      org_phone: K?.state?.org?.phone || '',
      branch_name: K?.state?.branches?.[0]?.name || '',
      currency: lang === 'en' ? 'ETB' : 'ብር',
      date: K?.todayEatIso?.() || new Date().toISOString().slice(0, 10),
      ...vars
    };

    if (channel === 'sms') {
      const raw = lang === 'en' ? tpl.en.sms : tpl.am.sms; // SMS never duplicates languages to protect segment cost
      const text = clampSmsText(interpolateTemplate(raw, ctx), opts.maxSmsSegments || 2);
      return { ok: true, templateId: tpl.id, channel, lang: lang === 'en' ? 'en' : 'am', text, smsMeta: measureSms(text) };
    }

    if (channel === 'email') {
      if (lang === 'bi') {
        const amSub = interpolateTemplate(tpl.am.email.subject, ctx);
        const enSub = interpolateTemplate(tpl.en.email.subject, { ...ctx, currency: vars.currency || 'ETB' });
        const amBody = interpolateTemplate(tpl.am.email.body, ctx);
        const enBody = interpolateTemplate(tpl.en.email.body, { ...ctx, currency: vars.currency || 'ETB' });
        const att = `${interpolateTemplate(tpl.am.email.attachmentNote, ctx)}\n${interpolateTemplate(tpl.en.email.attachmentNote, ctx)}`;
        return {
          ok: true, templateId: tpl.id, channel, lang,
          subject: `${amSub} | ${enSub}`,
          body: `${amBody}\n\n────────────────────────\n\n${enBody}`,
          attachmentNote: att
        };
      }
      const pack = lang === 'en' ? tpl.en.email : tpl.am.email;
      return {
        ok: true, templateId: tpl.id, channel, lang,
        subject: interpolateTemplate(pack.subject, ctx),
        body: interpolateTemplate(pack.body, ctx),
        attachmentNote: interpolateTemplate(pack.attachmentNote, ctx)
      };
    }

    // Chat (Telegram / WhatsApp)
    if (lang === 'bi') {
      const amTxt = interpolateTemplate(tpl.am.chat, ctx);
      const enTxt = interpolateTemplate(tpl.en.chat, { ...ctx, currency: vars.currency || 'ETB' });
      return { ok: true, templateId: tpl.id, channel, lang, text: `${amTxt}\n\n──────────────\n\n${enTxt}` };
    }
    const rawChat = lang === 'en' ? tpl.en.chat : tpl.am.chat;
    return { ok: true, templateId: tpl.id, channel, lang, text: interpolateTemplate(rawChat, ctx) };
  }

  // Helper: Pick Credit Tier Template automatically by Due Date / Payment Event
  function selectCreditTemplate({ isPaymentReceived = false, dueDateIso = '', todayIso = '' } = {}) {
    if (isPaymentReceived) return 'CREDIT_TIER4_PAYMENT_THANKYOU';
    const today = todayIso || K?.todayEatIso?.() || new Date().toISOString().slice(0, 10);
    if (!dueDateIso) return 'CREDIT_TIER1_FRIENDLY';
    const dDue = new Date(`${dueDateIso}T00:00:00Z`).getTime();
    const dNow = new Date(`${today}T00:00:00Z`).getTime();
    const diffDays = Math.round((dDue - dNow) / 86400000);
    if (diffDays < 0) return 'CREDIT_TIER3_OVERDUE';
    if (diffDays === 0) return 'CREDIT_TIER2_DUE_TODAY';
    return 'CREDIT_TIER1_FRIENDLY';
  }

  // Helper: Build Template Variables cleanly from a KoraDocEngine Canonical Payload
  function varsFromDocPayload(payload, extras = {}) {
    const p = global.KoraDocEngine?.normalizePayload ? global.KoraDocEngine.normalizePayload(payload) : payload;
    const fmt = (n) => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const totalQty = (p.lines || []).reduce((s, l) => s + Number(l.qty || 0), 0);
    const itemsSummary = (p.lines || []).slice(0, 10).map((l, i) =>
      `• ${i + 1}. ${l.title} (${l.qty} ${l.unit || ''})`.trim()
    ).join('\n');

    return {
      org_name: p.branding?.orgAm || 'ኮራ ስቶክ',
      org_phone: p.branding?.phone || '',
      branch_name: p.branding?.branch || '',
      customer_name: p.recipient?.name || '-',
      customer_phone: p.recipient?.phone || '',
      supplier_name: p.recipient?.name || '-',
      invoice_no: p.docNo || '',
      date: String(p.issuedAtIso || '').slice(0, 10),
      due_date: p.dueDateIso || '',
      valid_until: p.dueDateIso || '',
      amount: fmt(p.totals?.balanceDue > 0 && p.docType === 'CREDIT_REMINDER' ? p.totals.balanceDue : p.totals?.grandTotal),
      grand_total: fmt(p.totals?.grandTotal || 0),
      paid_amount: fmt(p.totals?.paid || 0),
      remaining_balance: Number(p.totals?.balanceDue || 0) > 0 ? fmt(p.totals.balanceDue) : '',
      currency: p.totals?.currency === 'ETB' ? 'ብር' : (p.totals?.currency || 'ETB'),
      payment_accounts: p.branding?.bankInfo || '',
      tracking_link: p.verification?.shareUrl || '',
      items_summary: itemsSummary,
      total_qty: String(totalQty),
      notes: p.notes || '',
      hide_prices: Boolean(p.defaults?.hidePrices),
      ...extras
    };
  }

  function listTemplates(category = null) {
    return Object.values(MESSAGE_TEMPLATES)
      .filter((t) => !category || t.category === category)
      .map((t) => ({ id: t.id, category: t.category, tier: t.tier || null, label: t.label }));
  }

  const KoraTemplates = {
    MESSAGE_TEMPLATES,
    interpolateTemplate,
    measureSms,
    clampSmsText,
    renderMessage,
    selectCreditTemplate,
    varsFromDocPayload,
    listTemplates
  };

  if (K) K.templates = KoraTemplates;
  global.KoraTemplates = KoraTemplates;
})(typeof window !== 'undefined' ? window : globalThis);
