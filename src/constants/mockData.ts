import type { Song, Artist, Album, Playlist, Genre, Video } from '../types';

export const mockSongs: Song[] = [
  {
    id: 'devara-fear-song',
    youtubeId: 'CKpbdCciELk',
    sourceType: 'youtube',
    title: 'Fear Song',
    artistId: 'anirudh-ravichander',
    artistName: 'Anirudh Ravichander',
    albumId: 'album-devara',
    albumName: 'Devara: Part 1',
    duration: 195,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/1d/c6/af/1dc6af82-69e9-5341-5010-a9223fc25709/8903431001368_cover.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g1',
    moods: ['Mass', 'Energetic'],
    languages: ['Telugu']
  },
  {
    id: 'devara-chuttamalle',
    youtubeId: 'GWNrPJyRTcA',
    sourceType: 'youtube',
    title: 'Chuttamalle',
    artistId: 'anirudh-ravichander',
    artistName: 'Shilpa Rao, Anirudh Ravichander',
    albumId: 'album-devara',
    albumName: 'Devara: Part 1',
    duration: 222,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/86/7c/53/867c53cc-4efe-faef-a20e-8d9c896053db/8903431011411_cover.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g1',
    moods: ['Romantic', 'Melody'],
    languages: ['Telugu']
  },
  {
    id: 'pushpa2-pushpa-pushpa',
    youtubeId: 'EdvydlHCViY',
    sourceType: 'youtube',
    title: 'Pushpa Pushpa',
    artistId: 'devi-sri-prasad',
    artistName: 'Devi Sri Prasad, Nakash Aziz',
    albumId: 'album-pushpa-2',
    albumName: 'Pushpa 2: The Rule',
    duration: 256,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ac/d7/02/acd70261-cfa2-fafc-ad43-5cbb962715ce/8903431993366_cover.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g1',
    moods: ['Mass', 'Energetic'],
    languages: ['Telugu']
  },
  {
    id: 'pushpa2-angaaron',
    youtubeId: 'OgRoRBLZbUQ',
    sourceType: 'youtube',
    title: 'Angaaron (The Couple Song)',
    artistId: 'devi-sri-prasad',
    artistName: 'Shreya Ghoshal, Devi Sri Prasad',
    albumId: 'album-pushpa-2',
    albumName: 'Pushpa 2: The Rule',
    duration: 260,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ec/0d/51/ec0d51a1-51fd-700d-501a-6cb799544b1c/8903431001580_cover.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g1',
    moods: ['Romantic', 'Happy'],
    languages: ['Telugu']
  },
  {
    id: 'rrr-naatu-naatu',
    youtubeId: 'pBVtSwb5G7M',
    sourceType: 'youtube',
    title: 'Naatu Naatu',
    artistId: 'mm-keeravaani',
    artistName: 'Rahul Sipligunj, Kaala Bhairava, M.M. Keeravaani',
    albumId: 'album-rrr',
    albumName: 'RRR',
    duration: 214,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/dd/39/14/dd3914e5-a2f3-b355-51f3-9a1f0e3ca246/8903431853592_cover.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g1',
    moods: ['Energetic', 'Mass'],
    languages: ['Telugu']
  },
  {
    id: 'kalki-bhairava-anthem',
    youtubeId: '7WYcMZXic_w',
    sourceType: 'youtube',
    title: 'Bhairava Anthem',
    artistId: 'santhosh-narayanan',
    artistName: 'Diljit Dosanjh, Santhosh Narayanan',
    albumId: 'album-kalki',
    albumName: 'Kalki 2898 AD',
    duration: 163,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/e7/8e/31/e78e31e9-b22a-f3bc-d4a2-32eebd1b9878/198588442685.jpg/600x600bb.jpg',
    genreId: 'g1',
    moods: ['Mass', 'Energetic'],
    languages: ['Telugu', 'Punjabi']
  },
  {
    id: 'leo-naa-ready',
    youtubeId: 'szvt1vD0Uug',
    sourceType: 'youtube',
    title: 'Naa Ready',
    artistId: 'anirudh-ravichander',
    artistName: 'Thalapathy Vijay, Anirudh Ravichander',
    albumId: 'album-leo',
    albumName: 'Leo',
    duration: 248,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/c4/6a/75/c46a7536-9a9c-413f-face-f5877a996fb3/196871567046.jpg/600x600bb.jpg',
    isFeatured: true,
    genreId: 'g2',
    moods: ['Mass', 'Energetic'],
    languages: ['Tamil', 'Telugu']
  },
  {
    id: 'animal-arjan-vailly',
    youtubeId: 'zqGW6x_5N0k',
    sourceType: 'youtube',
    title: 'Arjan Vailly',
    artistId: 'bhupinder-babbal',
    artistName: 'Bhupinder Babbal, Manan Bhardwaj',
    albumId: 'album-animal',
    albumName: 'Animal',
    duration: 182,
    coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/db/ad/5e/dbad5e8b-0bee-d962-92d4-021c90e375ac/8902894362092_cover.jpg/600x600bb.jpg',
    genreId: 'g3',
    moods: ['Mass', 'Energetic'],
    languages: ['Hindi', 'Punjabi']
  }
];

export const mockArtists: Artist[] = [
  { id: 'anirudh-ravichander', name: 'Anirudh Ravichander', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/9da0a547b39e99bc35c6a9724aef91bf/1000x1000-000000-80-0-0.jpg' },
  { id: 'devi-sri-prasad', name: 'Devi Sri Prasad (DSP)', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/a904f8ee6cc4dcb472f75bd8ae1a21da/1000x1000-000000-80-0-0.jpg' },
  { id: 'mm-keeravaani', name: 'M.M. Keeravaani', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/ad2f663d5868b64b1a3b04e3958a9520/1000x1000-000000-80-0-0.jpg' },
  { id: 'santhosh-narayanan', name: 'Santhosh Narayanan', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/74004fed94dddf9ae2d7c83084eaf1ad/1000x1000-000000-80-0-0.jpg' },
  { id: 'ar-rahman', name: 'A.R. Rahman', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/e6bfa2ee147854dc35fdc5dd4950a084/1000x1000-000000-80-0-0.jpg' },
  { id: 'thaman-s', name: 'Thaman S', imageUrl: 'https://cdn-images.dzcdn.net/images/artist/f42d76b5c7e4e5dcb1afb373321f16c4/1000x1000-000000-80-0-0.jpg' },
];

export const mockAlbums: Album[] = [
  { id: 'album-devara', title: 'Devara: Part 1', artistId: 'anirudh-ravichander', artistName: 'Anirudh Ravichander', releaseYear: 2024, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ce/84/04/ce8404fd-0fb3-b42a-7497-642e68feb574/8903431001313_cover.jpg/600x600bb.jpg', songCount: 4 },
  { id: 'album-pushpa-2', title: 'Pushpa 2: The Rule', artistId: 'devi-sri-prasad', artistName: 'Devi Sri Prasad', releaseYear: 2024, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/ac/d7/02/acd70261-cfa2-fafc-ad43-5cbb962715ce/8903431993366_cover.jpg/600x600bb.jpg', songCount: 5 },
  { id: 'album-rrr', title: 'RRR', artistId: 'mm-keeravaani', artistName: 'M.M. Keeravaani', releaseYear: 2022, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/91/85/29/918529f8-5187-19c7-ac4f-983a9c7c5b78/8903431821683_cover.jpg/600x600bb.jpg', songCount: 7 },
  { id: 'album-kalki', title: 'Kalki 2898 AD', artistId: 'santhosh-narayanan', artistName: 'Santhosh Narayanan', releaseYear: 2024, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/7f/1c/51/7f1c518d-4311-3fd6-a610-f4acab73e7e0/198588725511.jpg/600x600bb.jpg', songCount: 5 },
  { id: 'album-leo', title: 'Leo', artistId: 'anirudh-ravichander', artistName: 'Anirudh Ravichander', releaseYear: 2023, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/c4/6a/75/c46a7536-9a9c-413f-face-f5877a996fb3/196871567046.jpg/600x600bb.jpg', songCount: 6 },
  { id: 'album-animal', title: 'Animal', artistId: 'various-artists', artistName: 'Various Artists', releaseYear: 2023, coverUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/fc/50/b3/fc50b3ca-c94b-58eb-a10c-80287d82eba3/8903431981196_cover.jpg/600x600bb.jpg', songCount: 8 },
];

export const mockPlaylists: Playlist[] = [
  { id: 'p1', userId: 'u1', title: 'OG Mass Hits', description: 'High voltage mass anthems from Indian cinema.', isPublic: true, coverUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=500&q=80', songs: mockSongs.filter(s => ['devara-fear-song', 'pushpa2-pushpa-pushpa', 'rrr-naatu-naatu', 'kalki-bhairava-anthem', 'leo-naa-ready', 'animal-arjan-vailly'].includes(s.id)) },
  { id: 'p2', userId: 'u1', title: 'Late Night Melodies', description: 'Soulful acoustic & romantic Telugu melodies.', isPublic: true, coverUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=500&q=80', songs: mockSongs.filter(s => ['devara-chuttamalle', 'pushpa2-angaaron'].includes(s.id)) },
  { id: 'p3', userId: 'u1', title: 'Anirudh Explosion', description: 'Unstoppable beats and viral tracks by Anirudh.', isPublic: true, coverUrl: 'https://images.unsplash.com/photo-1470229722913-7c090be5c520?w=500&q=80', songs: mockSongs.filter(s => s.artistName.includes('Anirudh')) },
  { id: 'p4', userId: 'u1', title: 'Pan-India Blockbusters', description: 'RRR, Pushpa 2, Kalki, Devara & Animal.', isPublic: true, coverUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=500&q=80', songs: mockSongs.filter(s => ['rrr-naatu-naatu', 'pushpa2-pushpa-pushpa', 'kalki-bhairava-anthem', 'devara-fear-song', 'animal-arjan-vailly', 'pushpa2-angaaron'].includes(s.id)) },
];

export const mockGenres: Genre[] = [
  { id: 'g1', name: 'Telugu', imageUrl: 'https://images.unsplash.com/photo-1588775468725-b467611bd9fa?w=500&q=80' },
  { id: 'g2', name: 'Tamil', imageUrl: 'https://images.unsplash.com/photo-1596700725516-09a2503d27eb?w=500&q=80' },
  { id: 'g3', name: 'Hindi', imageUrl: 'https://images.unsplash.com/photo-1563298723-dcfebaa392e3?w=500&q=80' },
  { id: 'g4', name: 'English', imageUrl: 'https://images.unsplash.com/photo-1493225457124-a1a2a5f56468?w=500&q=80' },
  { id: 'g5', name: 'Melody', imageUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=500&q=80' },
  { id: 'g6', name: 'Mass', imageUrl: 'https://images.unsplash.com/photo-1470229722913-7c090be5c520?w=500&q=80' },
  { id: 'g7', name: 'Romantic', imageUrl: 'https://images.unsplash.com/photo-1518599904199-0ca897819ddb?w=500&q=80' },
  { id: 'g8', name: 'Devotional', imageUrl: 'https://images.unsplash.com/photo-1601666687277-3e1147f2022b?w=500&q=80' },
];

export const mockVideos: Video[] = [
  { id: 'v1', title: 'Devara — Fear Song (Official Video)', artistId: 'anirudh-ravichander', artistName: 'Anirudh Ravichander', videoUrl: 'https://www.youtube.com/watch?v=e_tYx3y0E5s', thumbnailUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=800&q=80', duration: 195 },
  { id: 'v2', title: 'Pushpa 2 — Pushpa Pushpa (Official Video)', artistId: 'devi-sri-prasad', artistName: 'Devi Sri Prasad', videoUrl: 'https://www.youtube.com/watch?v=lA45V_y9g3M', thumbnailUrl: 'https://images.unsplash.com/photo-1470229722913-7c090be5c520?w=800&q=80', duration: 256 },
];
