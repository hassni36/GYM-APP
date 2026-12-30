import React from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ScreenHeader } from '../../components/ScreenHeader';
import { AiChatView } from '../../components/AiChatView';
import { COLORS } from '../../theme/tokens';

export const UserAiAssistantScreen: React.FC = () => {
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <ScreenHeader
        title="AI Fitness Assistant"
        subtitle="Personal Membership, Workouts & Attendance Guide"
      />
      <AiChatView
        apiPrefix="/member/ai"
        title="Your Personal Gym Assistant"
        welcomeText="Ask about your own membership status, remaining paid days, workout & diet plans, today's exercises, or attendance visits."
      />
    </SafeAreaView>
  );
};
