// Neighbourhood names for the city map, from OpenStreetMap (place=suburb/quarter/neighbourhood inside the
// map's area; © OpenStreetMap contributors, ODbL), in map metres (same projection as scripts/build-kochi-map.mjs).
// rank 2 = suburb (big letters), 1 = quarter, 0 = neighbourhood (only once zoomed in).
export const DISTRICTS = [
  { name: "Elamkulam", ml: "എളംകുളം", x: 1085, z: 1243, rank: 2 },
  { name: "Ernakulam North", ml: "എറണാകുളം നോര്‍ത്ത്", x: -469, z: -795, rank: 2 },
  { name: "Ernakulam South", ml: "എറണാകുളം തെക്ക്", x: -120, z: 1655, rank: 2 },
  { name: "Friendship Nagar", ml: "ഫ്രണ്ട്ഷിപ്പ് നഗർ", x: 1692, z: -1332, rank: 2 },
  { name: "Kaloor", ml: "കലൂർ", x: 224, z: -1396, rank: 2 },
  { name: "Pachalam", ml: "പച്ചാളം", x: -1112, z: -2026, rank: 2 },
  { name: "Shenoys", ml: "ഷേണായീസ്", x: -664, z: 504, rank: 2 },
  { name: "Pulleppady", ml: "പുല്ലേപ്പടി", x: -196, z: -15, rank: 1 },
  { name: "Boat Jetty", ml: "ബോട്ട് ജെട്ടി", x: -1254, z: 1122, rank: 0 },
  { name: "Gandhi Nagar", ml: "ഗാന്ധി നഗർ", x: 539, z: 1001, rank: 0 },
  { name: "Girinagar", ml: "ഗിരിനഗർ", x: 999, z: 2177, rank: 0 },
  { name: "North Panampilly Nagar", ml: "", x: 556, z: 1770, rank: 0 },
  { name: "Pallimukku", ml: "", x: -545, z: 1955, rank: 0 },
  { name: "Tagore Nagar", ml: "", x: 1497, z: 1967, rank: 0 },
];
