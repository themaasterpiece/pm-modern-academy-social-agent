import type { ContentCategory } from "../generated/prisma/enums.js";

/**
 * Evergreen topic bank. The AI strategist uses these as seeds and invents fresh angles;
 * the offline template engine uses them directly. None of these make factual claims
 * about the school's results, fees or achievements.
 */
export interface Topic {
  key: string;
  title: string;
  headline: string;
  subtext: string;
  bullets?: string[];
  hook: string;
  body: string;
  hi?: { headline: string; hook: string; body: string };
  visual: string; // illustrative image prompt
  template: "photo_headline" | "tip_card" | "quote";
  attribution?: string;
  /** IST months (1-12) when the topic is relevant. Omitted = all year. */
  months?: number[];
}

export const TOPICS: Record<ContentCategory, Topic[]> = {
  PARENT_EDUCATION: [
    { key: "screen-time", title: "Screen time at home", headline: "Less screen, more scene", subtext: "Simple ways to balance screen time for school-going children", bullets: ["Fix screen-free hours", "No phones at meals", "Swap 1 hour for outdoor play"], hook: "Does your child reach for the phone the moment homework ends?", body: "You are not alone. Small, consistent family rules work better than strict bans. Try fixing screen-free hours, keeping phones away during meals and replacing one hour a day with outdoor play or reading.", hi: { headline: "स्क्रीन कम, खेल ज़्यादा", hook: "क्या होमवर्क खत्म होते ही बच्चा मोबाइल माँगता है?", body: "सख्त पाबंदी से बेहतर हैं छोटे और रोज़ के नियम। खाने के समय फ़ोन दूर रखें और रोज़ एक घंटा बाहर खेलने या पढ़ने के लिए तय करें।" }, visual: "Indian family reading books together in a warm living room in the evening, child aged 8", template: "tip_card" },
    { key: "study-routine", title: "Building a study routine", headline: "A routine beats last-minute revision", subtext: "Help your child build a calm, daily study habit", bullets: ["Same time, same place", "Short breaks every 30 minutes", "Revise today what was taught today"], hook: "Exam stress usually starts weeks before the exam.", body: "A fixed study time, a quiet corner and 20–30 minute focus blocks help children learn without pressure. Ask them to explain one thing they learnt today — teaching is the best revision.", hi: { headline: "रोज़ की पढ़ाई, परीक्षा में आसानी", hook: "परीक्षा का तनाव परीक्षा से हफ़्तों पहले शुरू होता है।", body: "रोज़ एक तय समय, एक शांत कोना और 30 मिनट के छोटे सत्र बच्चों को बिना दबाव के सीखने में मदद करते हैं।" }, visual: "Indian schoolgirl studying at a neat desk with a lamp, notebooks, calm evening", template: "tip_card" },
    { key: "exam-stress", months: [1, 2, 3, 9, 10], title: "Handling exam stress", headline: "Marks matter. So does a calm mind.", subtext: "How parents can reduce exam anxiety at home", bullets: ["Talk about effort, not only marks", "Protect 8 hours of sleep", "Keep meals light and regular"], hook: "The words parents use before an exam stay with children for years.", body: "Praise effort, keep routines steady and make sure your child sleeps well. A relaxed child remembers more than a frightened one.", visual: "Indian mother calmly talking with her teenage son at a dining table, supportive mood", template: "tip_card" },
    { key: "confidence", title: "Building confidence", headline: "Confidence is built, one small chance at a time", subtext: "Let children order, ask, present and lead", bullets: ["Let them speak to shopkeepers", "Ask their opinion at dinner", "Celebrate trying, not only winning"], hook: "Shy today does not mean shy forever.", body: "Children grow confident when they get small, safe chances to speak and decide. Give them those chances at home — we do the same in class every day.", visual: "Young Indian student confidently presenting to classmates in a bright classroom", template: "tip_card" },
    { key: "reading-habit", title: "Reading habit", headline: "Raise a reader, raise a thinker", subtext: "Ten minutes of reading a day builds vocabulary for life", bullets: ["Read aloud together", "Let them pick the book", "Visit the library weekly"], hook: "Ten minutes a day. That's all it takes to start.", body: "Children who read daily build stronger vocabulary, imagination and focus. Read aloud together, let them choose books, and make reading a family ritual.", visual: "Indian children reading picture books on colourful mats in a school library", template: "tip_card" },
    { key: "nutrition", title: "Healthy tiffin", headline: "A good tiffin is half the school day", subtext: "Easy, healthy lunchbox ideas for busy parents", bullets: ["Add one fruit", "Prefer roti/poha over packaged snacks", "Send a water bottle every day"], hook: "What's in your child's tiffin today?", body: "Energy and focus in class depend on what children eat. Simple home food — poha, upma, roti-sabzi, a fruit — beats packaged snacks every time.", visual: "Healthy Indian school tiffin with roti, sabzi, fruit and water bottle, top view", template: "tip_card" },
    { key: "english-at-home", title: "English communication at home", headline: "English grows with everyday conversation", subtext: "No fancy tuition needed — just practice", bullets: ["Five English sentences at dinner", "Watch kids' content in English with subtitles", "Don't correct every mistake"], hook: "Your child doesn't need perfect English. They need practice without fear.", body: "Use small daily moments — describing the day, naming things at the market — to build fluency. Encourage, don't over-correct.", visual: "Indian father and daughter talking cheerfully while walking in a local market", template: "tip_card" },
  ],
  ACADEMIC: [
    { key: "activity-learning", title: "Learning by doing", headline: "We learn best when we do", subtext: "Activity-based learning in line with the CBSE approach", hook: "Why do children remember a science experiment years later?", body: "Because they did it themselves. Activity-based learning — models, experiments, group projects — turns lessons into experiences.", visual: "Indian students in school uniform doing a science experiment with a teacher, bright lab", template: "photo_headline" },
    { key: "concept-clarity", title: "Concept clarity over rote learning", headline: "Understand first. Marks follow.", subtext: "Why concept clarity matters from the primary classes", hook: "Memorising answers works for one exam. Understanding works for life.", body: "We focus on why and how, not only what. Children who understand concepts handle new questions with confidence — the direction CBSE assessment is moving in too.", visual: "Teacher explaining maths on a board to attentive Indian primary students", template: "photo_headline" },
    { key: "board-prep", months: [10, 11, 12, 1, 2], title: "Class X and XII preparation", headline: "Board exams: steady preparation, not panic", subtext: "Practice, feedback and revision — every week", hook: "Board year doesn't have to be a stressful year.", body: "Regular practice papers, timely feedback and a clear revision plan help students walk into board exams prepared and calm.", visual: "Indian senior secondary students revising together in a classroom, focused", template: "photo_headline" },
    { key: "stem", title: "STEM curiosity", headline: "Curiosity is the first step to science", subtext: "Encouraging questions in every classroom", hook: "“Why is the sky blue?” — the best questions start early.", body: "We encourage children to ask, test and explore. Curiosity today builds the scientists, engineers and problem-solvers of tomorrow.", visual: "Indian children looking at a model of the solar system in a classroom", template: "photo_headline" },
  ],
  SCHOOL_LIFE: [
    { key: "morning-assembly", title: "Morning assembly", headline: "Every day begins together", subtext: "Prayer, news, thought of the day — and a lot of confidence-building", hook: "What happens in the first 20 minutes of a school day?", body: "Morning assembly is where children practise speaking in public, learn discipline and start the day as one school family.", visual: "Indian school morning assembly in an open courtyard, students in neat rows", template: "photo_headline" },
    { key: "library", title: "Library time", headline: "Where stories and questions live", subtext: "A quiet place to read, think and imagine", hook: "Some of the best lessons happen between the pages of a book.", body: "Library periods help children discover reading for pleasure — the habit that supports every subject.", visual: "Indian students quietly reading in a bright school library with wooden shelves", template: "photo_headline" },
    { key: "sports", title: "Sports and play", headline: "Strong bodies, strong minds", subtext: "Play teaches teamwork, patience and resilience", hook: "The playground is a classroom too.", body: "Sports and games teach children to win with grace, lose with dignity and work as a team.", visual: "Indian school children playing on a green playground, running, joyful", template: "photo_headline" },
    { key: "art-culture", title: "Art and culture", headline: "Every child has a creative side", subtext: "Art, music and dance are part of growing up", hook: "Not every talent shows up in an exam paper.", body: "Art, music, dance and drama help children express themselves and build confidence on stage.", visual: "Indian children painting and drawing in an art room, colourful", template: "photo_headline" },
    { key: "lab", title: "Science lab", headline: "Lab days are favourite days", subtext: "Hands-on experiments make science real", hook: "Reading about science is good. Doing science is better.", body: "Experiments help students connect textbook concepts with what they see and touch.", visual: "Indian secondary students with lab coats doing chemistry experiment safely", template: "photo_headline" },
  ],
  PARENT_TRUST: [
    { key: "safety", title: "Child safety", headline: "Your child's safety is our first lesson", subtext: "Safe campus, careful supervision, clear processes", hook: "Every parent's first question is the right one: is my child safe?", body: "Supervision, safe drop-off and pick-up, and a caring staff are at the heart of a good school. Visit us and see our campus and processes for yourself.", visual: "Indian teacher guiding young students safely through a school gate, morning", template: "photo_headline" },
    { key: "ptm", title: "Parent–teacher partnership", headline: "Parents and teachers, one team", subtext: "Regular communication about your child's progress", hook: "The best results come when home and school talk to each other.", body: "Regular parent–teacher meetings and open communication help us understand every child better.", visual: "Indian parents meeting a teacher in a classroom, friendly conversation", template: "photo_headline" },
    { key: "individual-attention", title: "Individual attention", headline: "Every child is noticed", subtext: "Because no two children learn the same way", hook: "Is your child just a roll number, or someone their teachers truly know?", body: "We believe every child deserves to be seen, heard and supported at their own pace.", visual: "Indian teacher helping one student individually at a desk, kind and patient", template: "photo_headline" },
    { key: "discipline", title: "Discipline with care", headline: "Discipline that builds character", subtext: "Firm values, gentle guidance", hook: "Good discipline isn't about fear. It's about habits.", body: "Punctuality, respect and responsibility are taught every day — with patience, not pressure.", visual: "Neatly dressed Indian students walking in a line in a school corridor", template: "photo_headline" },
    { key: "wellbeing", title: "Student wellbeing", headline: "Happy children learn better", subtext: "We care about how your child feels, not only what they score", hook: "A child who feels safe and valued learns faster.", body: "Wellbeing, kindness and a positive environment are part of everything we do.", visual: "Smiling Indian primary students in a bright classroom, warm atmosphere", template: "photo_headline" },
  ],
  ADMISSIONS: [
    { key: "visit", title: "School visit invitation", headline: "Come, see our school for yourself", subtext: "Meet our teachers and walk through our campus", hook: "Choosing a school is a big decision. Seeing it in person helps.", body: "We welcome parents to visit the campus, meet our teachers and ask every question you have.", visual: "Welcoming Indian school entrance with greenery, parents and child arriving", template: "photo_headline" },
    { key: "early-years", title: "Early years (Nursery–UKG)", headline: "The early years shape a lifetime", subtext: "Play-based learning for Nursery, LKG and UKG", hook: "Ages 3 to 6 are when the brain grows the fastest.", body: "Our early-years classrooms focus on play, language, numbers and good habits in a caring setting.", visual: "Indian kindergarten children playing with colourful blocks with a teacher", template: "photo_headline" },
    { key: "choose-school", title: "How to choose a school", headline: "5 questions to ask before choosing a school", subtext: "A simple checklist for parents", bullets: ["How safe is the campus?", "How do teachers track progress?", "Is there time for sports and arts?"], hook: "Fees and distance matter. But ask these questions too.", body: "Look at safety, teaching approach, communication with parents and the balance of academics with activities. Visit, observe and ask.", visual: "Indian parents with a child looking at a school building, thoughtful", template: "tip_card" },
  ],
  ACHIEVEMENT: [
    { key: "effort", title: "Celebrating effort", headline: "Every effort deserves applause", subtext: "Celebrating the small wins that build big futures", hook: "Not every achievement comes with a trophy.", body: "We celebrate improvement, courage and consistency as much as top marks.", visual: "Indian students clapping in a classroom celebration, confetti, joyful", template: "photo_headline" },
  ],
  LOCAL: [
    { key: "gaya-heritage", title: "Gaya's heritage of learning", headline: "From the land of Bodh Gaya, a love for learning", subtext: "Our region has inspired seekers of knowledge for centuries", hook: "Gaya has been a place of learning and reflection for over 2,500 years.", body: "We are proud to educate children in a region with such a rich heritage — and to prepare them for a modern world.", visual: "Illustration of Indian children with books, soft temple-silhouette skyline at sunrise, Bihar", template: "photo_headline" },
    { key: "summer-heat", months: [4, 5, 6], title: "Summer heat safety", headline: "Beat the Gaya heat", subtext: "Keep children hydrated and safe this summer", bullets: ["Water bottle every day", "Light cotton clothes", "Avoid play in afternoon sun"], hook: "Gaya summers are tough — especially for little ones.", body: "Send a full water bottle, choose light cotton clothes and avoid outdoor play in peak afternoon heat.", visual: "Indian child drinking water from a bottle under a shady tree, summer", template: "tip_card" },
    { key: "winter-care", months: [11, 12, 1, 2], title: "Winter care", headline: "Warm mornings, healthy children", subtext: "Simple winter care for school-going children", bullets: ["Layer clothes", "Warm breakfast before school", "Keep vaccinations updated"], hook: "Foggy winter mornings in Gaya — is your child ready?", body: "Layers, a warm breakfast and enough sleep keep children healthy and alert during the cold months.", visual: "Indian children in school sweaters on a foggy winter morning, warm tones", template: "tip_card" },
  ],
  BRAND: [
    { key: "philosophy", title: "Our philosophy", headline: "Strong roots. Modern wings.", subtext: "Values-based, modern CBSE education in Gaya", hook: "What kind of person will your child become?", body: "We believe in strong values, clear concepts and modern skills — so children grow into confident, responsible people.", visual: "Indian students walking happily in a school corridor with sunlight", template: "photo_headline" },
    { key: "teachers", title: "Our teachers", headline: "Great schools are built by great teachers", subtext: "Patient, caring and always learning", hook: "Ask any adult about their favourite teacher — they'll remember a name.", body: "Our teachers bring patience, care and continuous learning to every classroom.", visual: "Indian female teacher smiling while teaching a class, warm classroom", template: "photo_headline" },
    { key: "quote", title: "Quote", headline: "The function of education is to teach one to think intensively and to think critically.", subtext: "", hook: "A thought for every parent today.", body: "Intelligence plus character — that is the goal of true education.", visual: "", template: "quote", attribution: "Martin Luther King Jr." },
  ],
};

export const CTA_BANK = [
  "Visit our campus",
  "Enquire about admissions",
  "Contact the school office",
  "Schedule a school visit",
  "Learn more about our academic programmes",
  "Talk to us on WhatsApp",
];

export const CATEGORY_LABEL: Record<ContentCategory, string> = {
  ACADEMIC: "Academics",
  SCHOOL_LIFE: "School Life",
  PARENT_TRUST: "Safe & Caring",
  ADMISSIONS: "Admissions",
  PARENT_EDUCATION: "Parent Tip",
  ACHIEVEMENT: "Proud Moment",
  LOCAL: "Gaya",
  BRAND: "Our School",
};
