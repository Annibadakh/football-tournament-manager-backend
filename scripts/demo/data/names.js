// Fictional people: common Indian first names and surnames, grouped by region so a player from
// Kochi or Shillong gets a name that fits their city
// prettier-ignore
const FIRST_NAMES = {
  male: [
    "Aarav", "Aditya", "Akash", "Amey", "Aniket", "Arjun", "Aryan", "Ashish", "Chinmay", "Darshan",
    "Dev", "Dhruv", "Gaurav", "Harsh", "Ishaan", "Jay", "Kabir", "Karan", "Kunal", "Manas",
    "Mihir", "Nikhil", "Omkar", "Pranav", "Prathamesh", "Rahul", "Rohan", "Sahil", "Sameer", "Sanket",
    "Shubham", "Siddharth", "Soham", "Tanmay", "Tejas", "Varun", "Vedant", "Vikram", "Yash", "Yuvraj",
    "Abhishek", "Ajay", "Anand", "Deepak", "Faisal", "Imran", "Joel", "Kevin", "Nitin", "Rajesh",
  ],
  female: [
    "Aditi", "Ananya", "Anushka", "Diya", "Gauri", "Isha", "Janhavi", "Kavya", "Kiara", "Madhura",
    "Mrunal", "Neha", "Nidhi", "Pooja", "Pranjal", "Priya", "Radhika", "Riya", "Sakshi", "Sanika",
    "Sanjana", "Shreya", "Siya", "Sneha", "Tanvi", "Tejal", "Vaishnavi", "Zara", "Ankita", "Meera",
  ],
  other: ["Ash", "Kiran", "Noor", "Sam", "Shan"],
};

// prettier-ignore
const REGIONAL = {
  maharashtra: {
    surnames: [
      "Patil", "Deshmukh", "Kulkarni", "Joshi", "Jadhav", "Pawar", "Shinde", "Gaikwad", "Kale",
      "More", "Sawant", "Bhosale", "Chavan", "Deshpande", "Kadam", "Mane", "Salunkhe", "Thorat",
      "Wagh", "Gokhale", "Apte", "Naik", "Rane",
    ],
  },
  karnataka: { surnames: ["Gowda", "Hegde", "Rao", "Shetty", "Kamath", "Bhat", "Nayak"] },
  bengal: { surnames: ["Banerjee", "Chatterjee", "Das", "Ghosh", "Mukherjee", "Sen", "Bose"] },
  goa: { surnames: ["Fernandes", "D'Souza", "Pereira", "Rodrigues", "Colaco", "Gomes", "Dias"] },
  kerala: { surnames: ["Nair", "Menon", "Pillai", "Kurian", "Thomas", "Varghese", "Mathew"] },
  delhi: { surnames: ["Sharma", "Verma", "Singh", "Malhotra", "Kapoor", "Arora", "Gupta"] },
  telangana: { surnames: ["Reddy", "Rao", "Naidu", "Goud", "Varma"] },
  northeast: {
    surnames: ["Lyngdoh", "Kharkongor", "Syiem", "Lalremsiama", "Zothanpuia", "Lalchhanhima"],
  },
};

module.exports = { FIRST_NAMES, REGIONAL };
