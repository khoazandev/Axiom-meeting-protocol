export type ThemePresetId =
  | 'default'
  | 'modern-minimalist'
  | 'tech-innovation'
  | 'ocean-depths'
  | 'arctic-frost'
  | 'forest-canopy'
  | 'botanical-garden'
  | 'sunset-boulevard'
  | 'golden-hour'
  | 'desert-rose'
  | 'midnight-galaxy';

export interface ThemePresetDefinition {
  id: ThemePresetId;
  name: string;
  tagline: string;
  bestFor: string;
  swatches: [string, string, string, string];
  recommendedMode: 'light' | 'dark';
}

export const THEME_PRESETS: ThemePresetDefinition[] = [
  {
    id: 'default',
    name: 'Axiom Default',
    tagline: 'Trung tính sắc nét với một điểm nhấn xanh dương chuẩn.',
    bestFor: 'Dashboard vận hành & công việc hàng ngày',
    swatches: ['#2563eb', '#f7f8fa', '#12161f', '#111827'],
    recommendedMode: 'light',
  },
  {
    id: 'modern-minimalist',
    name: 'Modern Minimalist',
    tagline: 'Bảng màu grayscale hiện đại, gọn gàng, độ tương phản tinh tế.',
    bestFor: 'Quản trị doanh nghiệp, tối giản kiểu Linear / Notion',
    swatches: ['#36454f', '#708090', '#d3d3d3', '#ffffff'],
    recommendedMode: 'light',
  },
  {
    id: 'tech-innovation',
    name: 'Tech Innovation',
    tagline: 'Tương phản cao với xanh điện tử và nền tối kỹ thuật.',
    bestFor: 'Sản phẩm công nghệ, AI, đội ngũ kỹ thuật',
    swatches: ['#0066ff', '#00bcd4', '#1e1e1e', '#ffffff'],
    recommendedMode: 'dark',
  },
  {
    id: 'ocean-depths',
    name: 'Ocean Depths',
    tagline: 'Xanh hải quân sâu và xanh ngọc dịu mắt, tạo cảm giác tin cậy.',
    bestFor: 'Báo cáo tài chính, tư vấn, ban lãnh đạo',
    swatches: ['#1a2332', '#2d8b8b', '#a8dadc', '#f1faee'],
    recommendedMode: 'dark',
  },
  {
    id: 'arctic-frost',
    name: 'Arctic Frost',
    tagline: 'Mát mẻ, trong trẻo với xanh thép và nền sáng băng tinh khiết.',
    bestFor: 'Y tế, dữ liệu chính xác, giao diện làm việc ban ngày',
    swatches: ['#4a6fa5', '#d4e4f7', '#c0c0c0', '#fafafa'],
    recommendedMode: 'light',
  },
  {
    id: 'forest-canopy',
    name: 'Forest Canopy',
    tagline: 'Tông xanh rừng trầm ấm, nền trắng ngà dịu nhẹ cho mắt.',
    bestFor: 'Làm việc dài giờ, môi trường tập trung cao',
    swatches: ['#2d4a2b', '#7d8471', '#a4ac86', '#faf9f6'],
    recommendedMode: 'light',
  },
  {
    id: 'botanical-garden',
    name: 'Botanical Garden',
    tagline: 'Xanh dương xỉ tươi mới kết hợp điểm nhấn vàng hổ phách.',
    bestFor: 'Sáng tạo nội dung, cộng tác nhóm nhẹ nhàng',
    swatches: ['#4a7c59', '#f9a620', '#b7472a', '#f5f3ed'],
    recommendedMode: 'light',
  },
  {
    id: 'sunset-boulevard',
    name: 'Sunset Boulevard',
    tagline: 'Cam đất ấm áp phối xanh thẫm giàu năng lượng.',
    bestFor: 'Marketing, trình chiếu dự án, pitch deck',
    swatches: ['#e76f51', '#f4a261', '#e9c46a', '#264653'],
    recommendedMode: 'light',
  },
  {
    id: 'golden-hour',
    name: 'Golden Hour',
    tagline: 'Hổ phách mùa thu và nâu espresso ấm áp, sang trọng.',
    bestFor: 'Thương hiệu dịch vụ, không gian ấm cúng',
    swatches: ['#d99100', '#c1666b', '#d4b896', '#4a403a'],
    recommendedMode: 'light',
  },
  {
    id: 'desert-rose',
    name: 'Desert Rose',
    tagline: 'Hồng đất dịu nhẹ kết hợp đỏ rượu vang thanh lịch.',
    bestFor: 'Thiết kế, nhân sự, thương hiệu tinh tế',
    swatches: ['#5d2e46', '#b87d6d', '#d4a5a5', '#f5ebe4'],
    recommendedMode: 'light',
  },
  {
    id: 'midnight-galaxy',
    name: 'Midnight Galaxy',
    tagline: 'Tím thẫm vũ trụ kết hợp sắc lavender và bạc huyền bí.',
    bestFor: 'Dark mode chuyên sâu, sáng tạo, làm việc ban đêm',
    swatches: ['#2b1e3e', '#4a4e8f', '#a490c2', '#e6e6fa'],
    recommendedMode: 'dark',
  },
];

export function getThemePresetById(id: string | null | undefined): ThemePresetDefinition {
  return THEME_PRESETS.find((p) => p.id === id) || THEME_PRESETS[0];
}
