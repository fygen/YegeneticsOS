export type OsmPoiCategory =
	| 'cafe'
	| 'restaurant'
	| 'mosque'
	| 'medical'
	| 'transit'
	| 'shop'
	| 'education'
	| 'park'
	| 'civic'
	| 'landmark';

export interface OsmPoiVisualSpec {
	category: OsmPoiCategory;
	icon: string;
	cyberHex: string;
	dayHex: string;
	labelTr: string;
	labelEn: string;
	hasAwningGlow?: boolean;
}

const SPECS: Record<OsmPoiCategory, OsmPoiVisualSpec> = {
	cafe: {
		category: 'cafe',
		icon: '☕',
		cyberHex: '#ff9e00',
		dayHex: '#d97706',
		labelTr: 'Kafe / Fırın',
		labelEn: 'Cafe / Bakery',
		hasAwningGlow: true
	},
	restaurant: {
		category: 'restaurant',
		icon: '🍽',
		cyberHex: '#ff7a2f',
		dayHex: '#ea580c',
		labelTr: 'Restoran / Yemek',
		labelEn: 'Restaurant / Food',
		hasAwningGlow: true
	},
	mosque: {
		category: 'mosque',
		icon: '🕌',
		cyberHex: '#ffe600',
		dayHex: '#059669',
		labelTr: 'Cami / İbadethane',
		labelEn: 'Mosque / Worship'
	},
	medical: {
		category: 'medical',
		icon: '✚',
		cyberHex: '#ff3366',
		dayHex: '#dc2626',
		labelTr: 'Eczane / Sağlık',
		labelEn: 'Pharmacy / Medical',
		hasAwningGlow: true
	},
	transit: {
		category: 'transit',
		icon: '🚇',
		cyberHex: '#00f0ff',
		dayHex: '#0284c7',
		labelTr: 'Metro / Vapur / Durak',
		labelEn: 'Transit / Station'
	},
	shop: {
		category: 'shop',
		icon: '🛒',
		cyberHex: '#b44cff',
		dayHex: '#7c3aed',
		labelTr: 'Çarşı / Mağaza',
		labelEn: 'Shop / Retail',
		hasAwningGlow: true
	},
	education: {
		category: 'education',
		icon: '🎓',
		cyberHex: '#38bdf8',
		dayHex: '#2563eb',
		labelTr: 'Okul / Kültür',
		labelEn: 'School / Library'
	},
	park: {
		category: 'park',
		icon: '🌳',
		cyberHex: '#00ff9d',
		dayHex: '#16a34a',
		labelTr: 'Park / Meydan',
		labelEn: 'Park / Green'
	},
	civic: {
		category: 'civic',
		icon: '🏛',
		cyberHex: '#60a5fa',
		dayHex: '#334155',
		labelTr: 'Kamu / Hizmet',
		labelEn: 'Civic / Public'
	},
	landmark: {
		category: 'landmark',
		icon: '📍',
		cyberHex: '#00e5ff',
		dayHex: '#0f766e',
		labelTr: 'Mekan / Yapı',
		labelEn: 'Place / POI'
	}
};

export function getOsmPoiSpec(category: OsmPoiCategory): OsmPoiVisualSpec {
	return SPECS[category];
}

export function classifyOsmPoi(tags: Record<string, string | number | boolean>): OsmPoiVisualSpec {
	const bag = [
		tags.amenity,
		tags.shop,
		tags.class,
		tags.subclass,
		tags.railway,
		tags.public_transport,
		tags.leisure,
		tags.tourism,
		tags.building
	]
		.filter((v) => v !== undefined && v !== null)
		.map((v) => String(v).toLowerCase())
		.join(' ');

	if (/\b(cafe|coffee|bakery|tea|pastry|ice_cream)\b/.test(bag)) {
		return SPECS.cafe;
	}
	if (/\b(restaurant|fast_food|food_court|bar|pub|bistro|kebab)\b/.test(bag)) {
		return SPECS.restaurant;
	}
	if (/\b(place_of_worship|mosque|church|synagogue|temple|religious)\b/.test(bag)) {
		return SPECS.mosque;
	}
	if (/\b(pharmacy|hospital|clinic|doctors|dentist|veterinary|health)\b/.test(bag)) {
		return SPECS.medical;
	}
	if (/\b(station|subway|metro|railway|ferry_terminal|ferry|bus_stop|bus_station|tram_stop|tram|pier)\b/.test(bag)) {
		return SPECS.transit;
	}
	if (tags.shop !== undefined || /\b(supermarket|mall|department_store|convenience|clothes|books|commercial|retail|market)\b/.test(bag)) {
		return SPECS.shop;
	}
	if (/\b(school|university|college|kindergarten|library|museum)\b/.test(bag)) {
		return SPECS.education;
	}
	if (/\b(park|garden|playground|pitch|recreation_ground)\b/.test(bag)) {
		return SPECS.park;
	}
	if (/\b(townhall|police|post_office|bank|courthouse|fire_station|municipality|public|civic)\b/.test(bag)) {
		return SPECS.civic;
	}
	return SPECS.landmark;
}
