/**
 * Seed list of occasions for the content calendar. Dates for 2027 lunar festivals are taken from
 * officeholidays.com/countries/india/2027 (accessed 13 Dec 2026) and should be re-checked each year
 * in Admissions & Campaigns → Festivals. All dates are IST calendar dates.
 */
export interface Occasion {
  key: string;
  name: string;
  date: string; // YYYY-MM-DD (IST)
  kind: "festival" | "national" | "awareness" | "local";
  theme: string;
  format: "IMAGE" | "STORY" | "REEL";
}

export const OCCASIONS: Occasion[] = [
  { key: "maths-day-2026", name: "National Mathematics Day", date: "2026-12-22", kind: "awareness", theme: "Srinivasa Ramanujan, maths as everyday thinking for children", format: "IMAGE" },
  { key: "christmas-2026", name: "Christmas", date: "2026-12-25", kind: "festival", theme: "Joy, kindness and sharing", format: "IMAGE" },
  { key: "new-year-2027", name: "New Year", date: "2027-01-01", kind: "festival", theme: "Fresh starts, new learning goals for families", format: "IMAGE" },
  { key: "vivekananda-2027", name: "National Youth Day", date: "2027-01-12", kind: "awareness", theme: "Swami Vivekananda, confidence and character in young people", format: "STORY" },
  { key: "makar-sankranti-2027", name: "Makar Sankranti", date: "2027-01-14", kind: "festival", theme: "Til-gud, kites, the harvest season in Bihar", format: "IMAGE" },
  { key: "republic-day-2027", name: "Republic Day", date: "2027-01-26", kind: "national", theme: "Constitution, citizenship, responsibility", format: "IMAGE" },
  { key: "vasant-panchami-2027", name: "Vasant Panchami (Saraswati Puja)", date: "2027-02-11", kind: "festival", theme: "Knowledge, learning, spring", format: "IMAGE" },
  { key: "science-day-2027", name: "National Science Day", date: "2027-02-28", kind: "awareness", theme: "Curiosity, C.V. Raman, hands-on science", format: "REEL" },
  { key: "eid-ul-fitr-2027", name: "Eid-ul-Fitr", date: "2027-03-10", kind: "festival", theme: "Togetherness and gratitude", format: "IMAGE" },
  { key: "holi-2027", name: "Holi", date: "2027-03-22", kind: "festival", theme: "Colours, safe and eco-friendly celebration", format: "IMAGE" },
  { key: "bihar-diwas-2027", name: "Bihar Diwas", date: "2027-03-22", kind: "local", theme: "Pride in Bihar's heritage of learning — Nalanda, Bodh Gaya", format: "STORY" },
  { key: "ambedkar-2027", name: "Dr. B. R. Ambedkar Jayanti", date: "2027-04-14", kind: "national", theme: "Education as empowerment", format: "STORY" },
  { key: "ram-navami-2027", name: "Ram Navami", date: "2027-04-15", kind: "festival", theme: "Values and family", format: "STORY" },
  { key: "buddha-purnima-2027", name: "Buddha Purnima", date: "2027-05-20", kind: "local", theme: "Gaya and Bodh Gaya's heritage, mindfulness for children", format: "IMAGE" },
  { key: "environment-day-2027", name: "World Environment Day", date: "2027-06-05", kind: "awareness", theme: "Plant a tree, reduce plastic, green habits at home", format: "REEL" },
  { key: "yoga-day-2027", name: "International Yoga Day", date: "2027-06-21", kind: "awareness", theme: "Healthy minds and bodies", format: "REEL" },
  { key: "independence-day-2027", name: "Independence Day", date: "2027-08-15", kind: "national", theme: "Freedom, gratitude, responsibility", format: "IMAGE" },
  { key: "raksha-bandhan-2027", name: "Raksha Bandhan", date: "2027-08-17", kind: "festival", theme: "Siblings, care and respect", format: "IMAGE" },
  { key: "janmashtami-2027", name: "Janmashtami", date: "2027-08-24", kind: "festival", theme: "Joy and values", format: "STORY" },
  { key: "teachers-day-2027", name: "Teachers' Day", date: "2027-09-05", kind: "awareness", theme: "Thank you teachers, Dr. S. Radhakrishnan", format: "REEL" },
  { key: "hindi-diwas-2027", name: "Hindi Diwas", date: "2027-09-14", kind: "awareness", theme: "Celebrating Hindi alongside English communication", format: "IMAGE" },
  { key: "gandhi-jayanti-2027", name: "Gandhi Jayanti", date: "2027-10-02", kind: "national", theme: "Truth, simplicity, cleanliness", format: "IMAGE" },
  { key: "dussehra-2027", name: "Dussehra", date: "2027-10-09", kind: "festival", theme: "Victory of good over evil", format: "IMAGE" },
  { key: "diwali-2027", name: "Diwali", date: "2027-10-29", kind: "festival", theme: "Light, safe and eco-friendly Diwali", format: "IMAGE" },
  { key: "chhath-2027", name: "Chhath Puja", date: "2027-11-04", kind: "local", theme: "Bihar's most cherished festival — devotion, discipline, family", format: "IMAGE" },
  { key: "childrens-day-2027", name: "Children's Day", date: "2027-11-14", kind: "awareness", theme: "Every child is unique", format: "REEL" },
  { key: "maths-day-2027", name: "National Mathematics Day", date: "2027-12-22", kind: "awareness", theme: "Srinivasa Ramanujan, maths in daily life", format: "IMAGE" },
  { key: "christmas-2027", name: "Christmas", date: "2027-12-25", kind: "festival", theme: "Joy, kindness and sharing", format: "IMAGE" },
];
