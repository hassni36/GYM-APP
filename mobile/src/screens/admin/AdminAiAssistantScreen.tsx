import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AiChatView } from '../../components/AiChatView';
import { COLORS } from '../../theme/tokens';

interface Props {
  onOpenMenu: () => void;
}

export const AdminAiAssistantScreen: React.FC<Props> = ({ onOpenMenu }) => {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <ScreenHeader
        title="AI Business Assistant"
        subtitle="Live Firestore Revenue, Attendance & Member Intelligence"
        onMenuPress={onOpenMenu}
      />
      <AiChatView
        apiPrefix="/admin/ai"
        title="Fitness Freak AI Business Analyst"
        welcomeText="Ask about monthly collected revenue, outstanding balances, active or frozen memberships, expiring plans, attendance trends, or inactive members."
      />
    </SafeAreaView>
  );
};
