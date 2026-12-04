// Real cities with approximate centre coordinates, and fictional grounds in real neighbourhoods.
// Google place ids start with "demo_" so they never clash with places fetched from Google.
//
// The Pune cluster drives "near me" (50 km): Pimpri-Chinchwad and Talegaon are inside it,
// Lonavala (~54 km) is just outside. Kolhapur/Nagpur/Mumbai: same state, other districts.
// prettier-ignore
const CITIES = [
  { key: "pune", name: "Pune", district: "Pune", state: "Maharashtra", region: "maharashtra", pincode: "411001", lat: 18.5204, lng: 73.8567 },
  { key: "pcmc", name: "Pimpri-Chinchwad", district: "Pune", state: "Maharashtra", region: "maharashtra", pincode: "411018", lat: 18.6298, lng: 73.7997 },
  { key: "talegaon", name: "Talegaon Dabhade", district: "Pune", state: "Maharashtra", region: "maharashtra", pincode: "410506", lat: 18.7357, lng: 73.6758 },
  { key: "lonavala", name: "Lonavala", district: "Pune", state: "Maharashtra", region: "maharashtra", pincode: "410401", lat: 18.7546, lng: 73.4062 },
  { key: "mumbai", name: "Mumbai", district: "Mumbai", state: "Maharashtra", region: "maharashtra", pincode: "400001", lat: 19.076, lng: 72.8777 },
  { key: "nagpur", name: "Nagpur", district: "Nagpur", state: "Maharashtra", region: "maharashtra", pincode: "440001", lat: 21.1458, lng: 79.0882 },
  { key: "kolhapur", name: "Kolhapur", district: "Kolhapur", state: "Maharashtra", region: "maharashtra", pincode: "416003", lat: 16.705, lng: 74.2433 },
  { key: "bengaluru", name: "Bengaluru", district: "Bengaluru Urban", state: "Karnataka", region: "karnataka", pincode: "560001", lat: 12.9716, lng: 77.5946 },
  { key: "kolkata", name: "Kolkata", district: "Kolkata", state: "West Bengal", region: "bengal", pincode: "700001", lat: 22.5726, lng: 88.3639 },
  { key: "panaji", name: "Panaji", district: "North Goa", state: "Goa", region: "goa", pincode: "403001", lat: 15.4909, lng: 73.8278 },
  { key: "margao", name: "Margao", district: "South Goa", state: "Goa", region: "goa", pincode: "403601", lat: 15.2832, lng: 73.9862 },
  { key: "kochi", name: "Kochi", district: "Ernakulam", state: "Kerala", region: "kerala", pincode: "682001", lat: 9.9312, lng: 76.2673 },
  { key: "malappuram", name: "Malappuram", district: "Malappuram", state: "Kerala", region: "kerala", pincode: "676505", lat: 11.051, lng: 76.0711 },
  { key: "delhi", name: "New Delhi", district: "New Delhi", state: "Delhi", region: "delhi", pincode: "110001", lat: 28.6139, lng: 77.209 },
  { key: "hyderabad", name: "Hyderabad", district: "Hyderabad", state: "Telangana", region: "telangana", pincode: "500001", lat: 17.385, lng: 78.4867 },
  { key: "shillong", name: "Shillong", district: "East Khasi Hills", state: "Meghalaya", region: "northeast", pincode: "793001", lat: 25.5788, lng: 91.8933 },
  { key: "aizawl", name: "Aizawl", district: "Aizawl", state: "Mizoram", region: "northeast", pincode: "796001", lat: 23.7271, lng: 92.7176 },
];

// Grounds / turfs (fictional names, real areas). [cityKey, name, area, lat, lng]
// prettier-ignore
const VENUES = [
  ["pune", "Kothrud Football Arena", "Kothrud", 18.5074, 73.8077],
  ["pune", "Baner Turf Park", "Baner", 18.559, 73.7868],
  ["pune", "Hadapsar Sports Ground", "Hadapsar", 18.5089, 73.926],
  ["pune", "Viman Nagar Kick Off Turf", "Viman Nagar", 18.5679, 73.9143],
  ["pcmc", "Nigdi Municipal Ground", "Nigdi", 18.6517, 73.7684],
  ["pcmc", "Wakad Five-a-Side Centre", "Wakad", 18.5986, 73.7631],
  ["talegaon", "Talegaon Sports Complex", "Talegaon Station", 18.7196, 73.6919],
  ["lonavala", "Lonavala Valley Ground", "Tungarli", 18.7605, 73.4005],
  ["mumbai", "Andheri Sports Turf", "Andheri West", 19.1364, 72.8296],
  ["mumbai", "Cooperage Football Field", "Colaba", 18.9218, 72.8302],
  ["nagpur", "Nagpur Civil Lines Ground", "Civil Lines", 21.1555, 79.0712],
  ["kolhapur", "Kolhapur Shahu Stadium Ground", "Shivaji Peth", 16.6985, 74.2271],
  ["bengaluru", "Koramangala Football Turf", "Koramangala", 12.9352, 77.6245],
  ["bengaluru", "Indiranagar Sports Arena", "Indiranagar", 12.9784, 77.6408],
  ["kolkata", "Salt Lake Football Ground", "Salt Lake", 22.5867, 88.4171],
  ["kolkata", "Maidan Club Ground", "Maidan", 22.5535, 88.3471],
  ["panaji", "Campal Football Ground", "Campal", 15.4987, 73.8172],
  ["margao", "Fatorda Practice Ground", "Fatorda", 15.2887, 73.9622],
  ["kochi", "Kaloor Turf Arena", "Kaloor", 9.9973, 76.2999],
  ["malappuram", "Kottappadi Football Ground", "Kottappadi", 11.0425, 76.0786],
  ["delhi", "Dwarka Sports Complex Ground", "Dwarka", 28.5921, 77.046],
  ["hyderabad", "Gachibowli Turf Park", "Gachibowli", 17.4401, 78.3489],
  ["shillong", "Polo Ground Shillong", "Polo", 25.5822, 91.8858],
  ["aizawl", "Lammual Ground", "Lammual", 23.7307, 92.7173],
];

module.exports = { CITIES, VENUES };
